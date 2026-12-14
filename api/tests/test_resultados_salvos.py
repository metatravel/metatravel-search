"""Resultado salvo das buscas: gravação junto do log, leitura só pelo dono, limpeza em 30 dias."""
import asyncio
import time
import uuid
from datetime import date, datetime, timedelta, timezone

import jwt
import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.models.milhas import RETENCAO_RESULTADOS_DIAS, BuscaLog, BuscaResultado
from app.schemas.busca import BuscaRequest, BuscaResponse

SECRET = "segredo-de-teste-com-mais-de-32-bytes!!"
DONO = str(uuid.uuid4())
OUTRO = str(uuid.uuid4())


def _token(sub: str) -> str:
    payload = {"sub": sub, "aud": "authenticated", "role": "authenticated", "exp": int(time.time()) + 600}
    return jwt.encode(payload, SECRET, algorithm="HS256")


def _resposta(n_ofertas: int = 0) -> BuscaResponse:
    return BuscaResponse(
        origem="GRU", destino="MIA", data_ida=date(2099, 3, 12), data_fim=date(2099, 3, 18),
        cabine="economica", total=n_ofertas, cache_hit=False, ofertas=[],
    )


@pytest.fixture(autouse=True)
def _config(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "")
    monkeypatch.setattr(settings, "supabase_jwt_secret", SECRET)
    monkeypatch.setattr(settings, "upstash_redis_rest_url", "")


class _SessaoGravacao:
    """Imita AsyncSessionLocal: guarda o que foi adicionado e dá id ao log no commit."""

    def __init__(self, falhar_no_segundo_commit=False):
        self.adicionados: list = []
        self.commits = 0
        self.falhar_no_segundo_commit = falhar_no_segundo_commit

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    def add(self, obj):
        self.adicionados.append(obj)

    async def commit(self):
        self.commits += 1
        for obj in self.adicionados:
            if isinstance(obj, BuscaLog) and obj.id is None:
                obj.id = 42
        if self.falhar_no_segundo_commit and self.commits == 2:
            raise RuntimeError("payload grande demais")


def test_busca_grava_log_e_resultado_completo(monkeypatch):
    from app.api import busca as api_mod

    sessao = _SessaoGravacao()
    monkeypatch.setattr(api_mod, "AsyncSessionLocal", lambda: sessao)
    req = BuscaRequest(origem="GRU", destino="MIA", data_ida=date(2099, 3, 15), cabine="economica")
    dono = uuid.UUID(DONO)
    asyncio.run(api_mod._gravar_log(req, dono, _resposta()))

    log, resultado = sessao.adicionados
    assert isinstance(log, BuscaLog) and log.origem == "GRU" and log.total_ofertas == 0
    assert isinstance(resultado, BuscaResultado)
    assert resultado.busca_id == 42 and resultado.user_id == dono
    # guardado como JSON (datas em texto), no mesmo formato que a tela recebe de /api/busca
    assert resultado.resposta["data_fim"] == "2099-03-18" and resultado.resposta["ofertas"] == []
    assert BuscaResponse.model_validate(resultado.resposta).destino == "MIA"


def test_falha_ao_gravar_resultado_mantem_o_log(monkeypatch):
    from app.api import busca as api_mod

    sessao = _SessaoGravacao(falhar_no_segundo_commit=True)
    monkeypatch.setattr(api_mod, "AsyncSessionLocal", lambda: sessao)
    req = BuscaRequest(origem="GRU", destino="MIA", data_ida=date(2099, 3, 15), cabine="economica")
    asyncio.run(api_mod._gravar_log(req, None, _resposta()))  # não levanta
    assert sessao.commits == 2  # o log foi confirmado antes; só o resultado falhou


class _Linhas:
    def __init__(self, valor):
        self.valor = valor

    def scalars(self):
        return self

    def first(self):
        return self.valor

    def all(self):
        return self.valor

    def scalar_one(self):
        return self.valor


def _cliente(execute):
    import index
    from app.database import get_session

    class _S:
        async def execute(self, stmt, *a, **k):
            return execute(stmt)

    async def _fake():
        yield _S()

    index.app.dependency_overrides[get_session] = _fake
    return TestClient(index.app)


@pytest.fixture
def limpar_overrides():
    yield
    import index

    index.app.dependency_overrides.clear()


def test_resultado_salvo_exige_login(limpar_overrides):
    c = _cliente(lambda stmt: _Linhas(None))
    assert c.get("/api/buscas/42/resultado").status_code == 401


def test_resultado_salvo_filtra_pelo_dono_e_404_quando_nao_e_dele(limpar_overrides):
    vistos: list[str] = []

    def execute(stmt):
        vistos.append(str(stmt.compile(compile_kwargs={"literal_binds": True})))
        return _Linhas(None)  # o banco não devolve nada: não existe ou é de outro usuário

    c = _cliente(execute)
    r = c.get("/api/buscas/42/resultado", headers={"Authorization": f"Bearer {_token(OUTRO)}"})
    assert r.status_code == 404
    assert f"{RETENCAO_RESULTADOS_DIAS} dias" in r.json()["detail"]
    sql = vistos[0]
    assert "busca_id = 42" in sql and "user_id" in sql and OUTRO.replace("-", "") in sql.replace("-", "")


def test_resultado_salvo_devolve_a_resposta_guardada(limpar_overrides):
    salvo = BuscaResultado(
        busca_id=42, user_id=uuid.UUID(DONO), resposta=_resposta().model_dump(mode="json"),
        criado_em=datetime(2026, 12, 13, 14, 30, tzinfo=timezone.utc),
    )
    c = _cliente(lambda stmt: _Linhas(salvo))
    r = c.get("/api/buscas/42/resultado", headers={"Authorization": f"Bearer {_token(DONO)}"})
    assert r.status_code == 200
    corpo = r.json()
    assert corpo["busca_id"] == 42 and corpo["salvo_em"].startswith("2026-12-13T14:30")
    assert corpo["resposta"]["origem"] == "GRU" and corpo["resposta"]["data_fim"] == "2099-03-18"


def test_resultado_salvo_antigo_ganha_a_marca_de_rota_internacional(limpar_overrides):
    def _o(destino):
        return {"origem": "GRU", "destino": destino, "data_ida": "2099-03-12", "cia_aerea": "smiles",
                "cabine": "economica", "programa": "smiles", "milhas": 40000, "fonte": "seats_aero"}

    resposta = _resposta().model_dump(mode="json")
    resposta["ofertas"] = [_o("MIA"), _o("VCP")]  # gravadas antes do campo `internacional` existir
    salvo = BuscaResultado(
        busca_id=42, user_id=uuid.UUID(DONO), resposta=resposta,
        criado_em=datetime(2026, 12, 13, 14, 30, tzinfo=timezone.utc),
    )
    c = _cliente(lambda stmt: _Linhas(salvo))
    r = c.get("/api/buscas/42/resultado", headers={"Authorization": f"Bearer {_token(DONO)}"})
    assert r.status_code == 200
    assert [o["internacional"] for o in r.json()["resposta"]["ofertas"]] == [True, False]


def test_minhas_buscas_informa_se_tem_resultado(limpar_overrides):
    log = BuscaLog(id=7, origem="GRU", destino="MIA", data_ida=date(2099, 3, 15), cabine="economica",
                   total_ofertas=9, criado_em=datetime(2026, 12, 13, tzinfo=timezone.utc))
    log2 = BuscaLog(id=6, origem="GRU", destino="LIS", data_ida=date(2099, 4, 10), cabine="executiva",
                    total_ofertas=3, criado_em=datetime(2026, 11, 1, tzinfo=timezone.utc))
    respostas = iter([_Linhas(2), _Linhas([(log, True), (log2, False)])])
    c = _cliente(lambda stmt: next(respostas))
    r = c.get("/api/buscas/minhas", headers={"Authorization": f"Bearer {_token(DONO)}"})
    assert r.status_code == 200
    assert [(i["id"], i["tem_resultado"]) for i in r.json()["items"]] == [(7, True), (6, False)]


def test_limpeza_apaga_so_resultados_com_mais_de_30_dias():
    from app.api.cron import limpar_resultados_antigos

    class _Res:
        rowcount = 5

    class _S:
        def __init__(self):
            self.stmt = None
            self.commitado = False

        async def execute(self, stmt):
            self.stmt = stmt
            return _Res()

        async def commit(self):
            self.commitado = True

        async def rollback(self):
            pass

    s = _S()
    assert asyncio.run(limpar_resultados_antigos(s)) == 5 and s.commitado
    sql = str(s.stmt.compile(compile_kwargs={"literal_binds": True}))
    assert sql.startswith("DELETE FROM metatravel.buscas_resultado") and "criado_em <" in sql
    limite = (datetime.now(timezone.utc) - timedelta(days=RETENCAO_RESULTADOS_DIAS)).strftime("%Y-%m-%d")
    assert limite in sql
    assert RETENCAO_RESULTADOS_DIAS == 30


def test_falha_na_limpeza_nao_derruba_o_cron():
    from app.api.cron import limpar_resultados_antigos

    class _S:
        rollback_chamado = False

        async def execute(self, stmt):
            raise RuntimeError("banco fora")

        async def commit(self):
            pass

        async def rollback(self):
            _S.rollback_chamado = True

    assert asyncio.run(limpar_resultados_antigos(_S())) is None and _S.rollback_chamado
