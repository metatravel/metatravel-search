"""
Administração dos pontos da tarifa de parceiro do Azul Pelo Mundo (sem banco real).
Rodar de dentro de api/:  python -m pytest -q
"""
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings  # noqa: E402
from app.models.milhas import TarifaAzulParceiro  # noqa: E402
from app.services import azul_pelo_mundo  # noqa: E402

SECRET = "segredo-de-teste-com-tamanho-suficiente-32b"
ADMIN_ID = str(uuid.uuid4())
OUTRO_ID = str(uuid.uuid4())


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "")
    monkeypatch.setattr(settings, "supabase_jwt_secret", SECRET)
    monkeypatch.setattr(settings, "admin_user_ids", ADMIN_ID)
    monkeypatch.setattr(settings, "upstash_redis_rest_url", "")
    monkeypatch.setattr(settings, "upstash_redis_rest_token", "")


def _cabecalho(user=ADMIN_ID) -> dict:
    payload = {"sub": user, "aud": "authenticated", "role": "authenticated", "exp": int(time.time()) + 600}
    return {"Authorization": f"Bearer {jwt.encode(payload, SECRET, algorithm='HS256')}"}


def _tarifa(id_, cia, destino, pontos, cabine="economica"):
    t = TarifaAzulParceiro(cia=cia, destino=destino, cabine=cabine, pontos=pontos)
    t.id = id_
    t.atualizado_em = datetime(2026, 12, 14, 21, 0, tzinfo=timezone.utc)
    return t


class _Resultado:
    def __init__(self, itens):
        self.itens = itens

    def scalar_one_or_none(self):
        return self.itens[0] if self.itens else None

    def scalars(self):
        return self

    def all(self):
        return self.itens


class _Sessao:
    """Guarda as tarifas em memória; o filtro do select é conferido pelos atributos do objeto."""

    def __init__(self, tarifas):
        self.tarifas = {t.id: t for t in tarifas}
        self.commits = 0

    async def execute(self, stmt, *_a, **_k):
        criterios = {c.left.name: c.right.value for c in getattr(stmt, "_where_criteria", ())}
        itens = [t for t in self.tarifas.values() if all(getattr(t, k) == v for k, v in criterios.items())]
        return _Resultado(sorted(itens, key=lambda t: (t.cia, t.cabine, t.destino)))

    async def get(self, _modelo, id_):
        return self.tarifas.get(id_)

    def add(self, obj):
        obj.id = max(self.tarifas, default=0) + 1
        self.tarifas[obj.id] = obj

    async def delete(self, obj):
        self.tarifas.pop(obj.id, None)

    async def commit(self):
        self.commits += 1

    async def refresh(self, _obj):
        pass


@pytest.fixture
def cliente():
    import index
    from app.database import get_session

    sessao = _Sessao([_tarifa(1, "UA", "US", 99_000), _tarifa(2, "CM", "PTY", 78_500)])

    async def _fake():
        yield sessao

    index.app.dependency_overrides[get_session] = _fake
    azul_pelo_mundo._mem.update(tabela={("X", "Y", "Z"): 1}, ts=time.monotonic())
    yield sessao, TestClient(index.app)
    index.app.dependency_overrides.clear()


def test_so_admin_acessa(cliente):
    _, c = cliente
    assert c.get("/api/admin/tarifas-azul").status_code == 401
    assert c.get("/api/admin/tarifas-azul", headers=_cabecalho(OUTRO_ID)).status_code == 403


def test_lista_ordenada(cliente):
    _, c = cliente
    r = c.get("/api/admin/tarifas-azul", headers=_cabecalho())
    assert r.status_code == 200
    assert [(t["cia"], t["destino"], t["pontos"]) for t in r.json()] == [("CM", "PTY", 78_500), ("UA", "US", 99_000)]


def test_atualiza_existente_e_invalida_o_cache(cliente):
    sessao, c = cliente
    r = c.put("/api/admin/tarifas-azul", json={"cia": "CM", "destino": " pty ", "pontos": 80_000}, headers=_cabecalho())
    assert r.status_code == 200
    corpo = r.json()
    assert (corpo["id"], corpo["destino"], corpo["pontos"], corpo["cabine"]) == (2, "PTY", 80_000, "economica")
    assert corpo["atualizado_em"].endswith(("Z", "+00:00"))
    assert len(sessao.tarifas) == 2
    assert azul_pelo_mundo._mem["tabela"] is None


def test_cria_nova_por_pais_e_por_cabine(cliente):
    sessao, c = cliente
    r = c.put("/api/admin/tarifas-azul", json={"cia": "CM", "destino": "PTY", "cabine": "executiva", "pontos": 146_000},
              headers=_cabecalho())
    assert r.status_code == 200 and r.json()["id"] == 3
    r = c.put("/api/admin/tarifas-azul", json={"cia": "CM", "destino": "CR", "pontos": 68_000}, headers=_cabecalho())
    assert r.status_code == 200
    assert len(sessao.tarifas) == 4


@pytest.mark.parametrize("corpo,trecho", [
    ({"cia": "CM", "destino": "ZZQ", "pontos": 80_000}, "Destino desconhecido"),
    ({"cia": "CM", "destino": "P1Y", "pontos": 80_000}, "Destino desconhecido"),
    ({"cia": "UA", "destino": "GRU", "pontos": 80_000}, "Brasil"),
    ({"cia": "UA", "destino": "BR", "pontos": 80_000}, "Brasil"),
])
def test_recusa_destino_invalido(cliente, corpo, trecho):
    sessao, c = cliente
    r = c.put("/api/admin/tarifas-azul", json=corpo, headers=_cabecalho())
    assert r.status_code == 422 and trecho in r.json()["detail"]
    assert sessao.commits == 0


@pytest.mark.parametrize("corpo", [
    {"cia": "AC", "destino": "YYZ", "pontos": 80_000},
    {"cia": "CM", "destino": "PTY", "pontos": 500},
    {"cia": "CM", "destino": "PTY", "pontos": 80_000, "cabine": "primeira"},
])
def test_recusa_cia_cabine_ou_pontos_fora_do_permitido(cliente, corpo):
    _, c = cliente
    assert c.put("/api/admin/tarifas-azul", json=corpo, headers=_cabecalho()).status_code == 422


def test_remove(cliente):
    sessao, c = cliente
    assert c.delete("/api/admin/tarifas-azul/1", headers=_cabecalho()).status_code == 204
    assert list(sessao.tarifas) == [2]
    assert azul_pelo_mundo._mem["tabela"] is None
    assert c.delete("/api/admin/tarifas-azul/1", headers=_cabecalho()).status_code == 404
