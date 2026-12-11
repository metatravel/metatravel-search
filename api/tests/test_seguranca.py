"""
Testes de controle de acesso da API (sem banco nem serviços externos).
Rodar de dentro de api/:  python -m pytest -q
"""
import sys
import time
import uuid
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings  # noqa: E402

SECRET = "segredo-de-teste-com-tamanho-suficiente-32b"
ADMIN_ID = str(uuid.uuid4())
USER_ID = str(uuid.uuid4())


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "")
    monkeypatch.setattr(settings, "supabase_jwt_secret", SECRET)
    monkeypatch.setattr(settings, "admin_user_ids", ADMIN_ID)
    monkeypatch.setattr(settings, "cron_secret", "")
    monkeypatch.setattr(settings, "upstash_redis_rest_url", "")
    monkeypatch.setattr(settings, "upstash_redis_rest_token", "")


def _token(sub: str, **extra) -> str:
    payload = {"sub": sub, "aud": "authenticated", "role": "authenticated",
               "exp": int(time.time()) + 600, **extra}
    return jwt.encode(payload, extra.pop("_secret", SECRET), algorithm="HS256")


@pytest.fixture
def client():
    import index
    from app.database import get_session

    class _FakeResult:
        def scalars(self):
            return self

        def all(self):
            return []

    class _FakeSession:
        async def execute(self, *_a, **_k):
            return _FakeResult()

    async def _fake_session():
        yield _FakeSession()

    index.app.dependency_overrides[get_session] = _fake_session
    yield TestClient(index.app)
    index.app.dependency_overrides.clear()


_BUSCA = {"origem": "GRU", "destino": "MIA", "data_ida": "2099-01-15", "cabine": "economica"}


def test_busca_sem_token_401(client):
    assert client.post("/api/busca", json=_BUSCA).status_code == 401


def test_busca_logado_sem_papel_403(client):
    r = client.post("/api/busca", json=_BUSCA, headers={"Authorization": f"Bearer {_token(USER_ID)}"})
    assert r.status_code == 403


def test_busca_user_metadata_nao_libera(client):
    tok = _token(USER_ID, user_metadata={"role": "cotador"})
    assert client.post("/api/busca", json=_BUSCA, headers={"Authorization": f"Bearer {tok}"}).status_code == 403


def test_busca_com_papel_cotador_passa_pelo_auth(client, monkeypatch):
    from app.api import busca as mod

    async def _fake(req, session):
        from app.services.orquestrador import ResultadoBusca
        return ResultadoBusca(ofertas=[], cache_hit=True)

    monkeypatch.setattr(mod, "buscar_passagens", _fake)
    tok = _token(USER_ID, app_metadata={"role": "cotador"})
    r = client.post("/api/busca", json=_BUSCA, headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 200


def test_busca_admin_tambem_cota(client, monkeypatch):
    from app.api import busca as mod

    async def _fake(req, session):
        from app.services.orquestrador import ResultadoBusca
        return ResultadoBusca(ofertas=[], cache_hit=True)

    monkeypatch.setattr(mod, "buscar_passagens", _fake)
    r = client.post("/api/busca", json=_BUSCA, headers={"Authorization": f"Bearer {_token(ADMIN_ID)}"})
    assert r.status_code == 200


def test_trips_sem_token_401(client):
    assert client.get("/api/trips?origem=GRU&destino=MIA&data=2099-01-15").status_code == 401


@pytest.mark.parametrize("path", ["/api/admin/debug-duffel", "/api/admin/debug-enrichment", "/api/admin/debug-auth"])
def test_endpoints_de_debug_removidos(client, path):
    r = client.get(path, headers={"Authorization": f"Bearer {_token(ADMIN_ID)}"})
    assert r.status_code in (404, 405)


def test_admin_sem_token_401(client):
    assert client.get("/api/admin/programas").status_code == 401


def test_admin_usuario_comum_403(client):
    h = {"Authorization": f"Bearer {_token(USER_ID)}"}
    assert client.get("/api/admin/programas", headers=h).status_code == 403
    r = client.post("/api/admin/programas/1/cotacao", json={"valor_brl": "1.00"}, headers=h)
    assert r.status_code == 403


def test_admin_user_metadata_nao_da_acesso(client):
    h = {"Authorization": f"Bearer {_token(USER_ID, user_metadata={'role': 'admin'})}"}
    assert client.get("/api/admin/programas", headers=h).status_code == 403


def test_admin_por_allowlist_200(client):
    h = {"Authorization": f"Bearer {_token(ADMIN_ID)}"}
    assert client.get("/api/admin/programas", headers=h).status_code == 200


def test_admin_por_app_metadata_200(client):
    h = {"Authorization": f"Bearer {_token(USER_ID, app_metadata={'role': 'admin'})}"}
    assert client.get("/api/admin/programas", headers=h).status_code == 200


def test_allowlist_vazia_ninguem_e_admin(client, monkeypatch):
    monkeypatch.setattr(settings, "admin_user_ids", "")
    h = {"Authorization": f"Bearer {_token(ADMIN_ID)}"}
    assert client.get("/api/admin/programas", headers=h).status_code == 403


def test_token_com_assinatura_errada_401(client):
    tok = jwt.encode({"sub": ADMIN_ID, "aud": "authenticated", "exp": int(time.time()) + 600},
                     "outro-segredo-qualquer-com-32-bytes!!", algorithm="HS256")
    r = client.get("/api/admin/programas", headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 401
    assert r.json()["detail"] == "Token inválido"


def test_token_sem_aud_authenticated_401(client):
    tok = jwt.encode({"sub": ADMIN_ID, "aud": "outra", "exp": int(time.time()) + 600}, SECRET, algorithm="HS256")
    assert client.get("/api/admin/programas", headers={"Authorization": f"Bearer {tok}"}).status_code == 401


def test_token_alg_none_401(client):
    tok = jwt.encode({"sub": ADMIN_ID, "aud": "authenticated"}, None, algorithm="none")
    assert client.get("/api/admin/programas", headers={"Authorization": f"Bearer {tok}"}).status_code == 401


def test_cron_sem_secret_configurado_fica_fechado(client):
    r = client.post("/api/cron/atualizar-cotacoes", headers={"Authorization": "Bearer "})
    assert r.status_code == 401


def test_cron_secret_errado_401(client, monkeypatch):
    monkeypatch.setattr(settings, "cron_secret", "certo")
    r = client.post("/api/cron/atualizar-cotacoes", headers={"Authorization": "Bearer errado"})
    assert r.status_code == 401


@pytest.mark.parametrize("qs", [
    "origem=GR&destino=MIA&data=2027-01-01",
    "origem=GRU&destino=MIA&data=amanha",
    "origem=GRU&destino=MIA&data=2027-01-01&programa=../x",
])
def test_trips_valida_parametros(client, qs):
    tok = _token(USER_ID, app_metadata={"role": "cotador"})
    assert client.get(f"/api/trips?{qs}", headers={"Authorization": f"Bearer {tok}"}).status_code == 422


def test_busca_sem_fonte_configurada_503(client, monkeypatch):
    from app.api import busca as mod
    from app.services.orquestrador import ResultadoBusca

    async def _fake(req, session):
        return ResultadoBusca(ofertas=[], fontes_consultadas=[])

    monkeypatch.setattr(mod, "buscar_passagens", _fake)
    r = client.post("/api/busca", json=_BUSCA, headers={"Authorization": f"Bearer {_token(ADMIN_ID)}"})
    assert r.status_code == 503


@pytest.mark.parametrize("origem", [123, None, ["GRU"], "123", "GR1", "ÀBC", "GRUU", " GR"])
def test_busca_iata_invalido_422(client, origem):
    body = dict(_BUSCA, origem=origem)
    r = client.post("/api/busca", json=body, headers={"Authorization": f"Bearer {_token(ADMIN_ID)}"})
    assert r.status_code == 422


def _com_papel():
    return {"Authorization": f"Bearer {_token(USER_ID, app_metadata={'role': 'cotador'})}"}


@pytest.mark.parametrize("data_fim,status", [
    ("2099-01-15", 200), ("2099-05-16", 200), ("2099-01-14", 422), ("2099-05-17", 422),
])
def test_busca_intervalo_de_datas(client, monkeypatch, data_fim, status):
    from app.api import busca as mod
    from app.services.orquestrador import ResultadoBusca
    visto = {}

    async def _fake(req, session):
        visto["fim"] = req.data_fim_efetiva.isoformat()
        return ResultadoBusca(ofertas=[], cache_hit=True)

    monkeypatch.setattr(mod, "buscar_passagens", _fake)
    r = client.post("/api/busca", json=dict(_BUSCA, data_fim=data_fim), headers=_com_papel())
    assert r.status_code == status
    if status == 200:
        assert visto["fim"] == data_fim
        assert r.json()["data_fim"] == data_fim


@pytest.mark.parametrize("extra,status", [
    ({"data_volta": "2099-01-20"}, 200),
    ({"data_volta": "2099-01-10"}, 422),                               # antes da ida
    ({"data_volta": "2099-01-20", "data_volta_fim": "2099-01-25"}, 200),
    ({"data_volta_fim": "2099-01-25"}, 422),                           # sem data_volta
    ({"data_volta": "2099-01-20", "data_volta_fim": "2099-01-19"}, 422),
])
def test_busca_ida_e_volta_validacao(client, monkeypatch, extra, status):
    from app.api import busca as mod
    from app.services.orquestrador import ResultadoBusca

    async def _fake(req, session):
        return ResultadoBusca(ofertas=[], cache_hit=True)

    monkeypatch.setattr(mod, "buscar_passagens", _fake)
    r = client.post("/api/busca", json=dict(_BUSCA, **extra), headers=_com_papel())
    assert r.status_code == status, r.text


def test_prepared_statements_com_nome_unico_para_o_pooler():
    """Pooler em transaction mode: nome sequencial colide entre instâncias (DuplicatePreparedStatementError)."""
    from app import database
    args = database._connect_args
    assert args["statement_cache_size"] == 0 and args["prepared_statement_cache_size"] == 0
    n1, n2 = args["prepared_statement_name_func"](), args["prepared_statement_name_func"]()
    assert n1 != n2 and n1.startswith("__asyncpg_") and n1.endswith("__")
