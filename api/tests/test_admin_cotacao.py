"""
Registro de cotação do milheiro com fonte (sem banco real).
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

SECRET = "segredo-de-teste-com-tamanho-suficiente-32b"
ADMIN_ID = str(uuid.uuid4())


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "")
    monkeypatch.setattr(settings, "supabase_jwt_secret", SECRET)
    monkeypatch.setattr(settings, "admin_user_ids", ADMIN_ID)
    monkeypatch.setattr(settings, "upstash_redis_rest_url", "")
    monkeypatch.setattr(settings, "upstash_redis_rest_token", "")


def _cabecalho() -> dict:
    payload = {"sub": ADMIN_ID, "aud": "authenticated", "role": "authenticated", "exp": int(time.time()) + 600}
    return {"Authorization": f"Bearer {jwt.encode(payload, SECRET, algorithm='HS256')}"}


class _Programa:
    id = 1
    slug = "smiles"


class _Sessao:
    def __init__(self):
        self.adicionados = []

    async def get(self, _modelo, _id):
        return _Programa()

    def add(self, obj):
        self.adicionados.append(obj)

    async def commit(self):
        pass

    async def refresh(self, obj):
        obj.id = 99
        obj.vigente_desde = datetime(2026, 12, 14, 17, 0, tzinfo=timezone.utc)


@pytest.fixture
def sessao_e_cliente():
    import index
    from app.database import get_session

    sessao = _Sessao()

    async def _fake():
        yield sessao

    index.app.dependency_overrides[get_session] = _fake
    yield sessao, TestClient(index.app)
    index.app.dependency_overrides.clear()


def test_grava_fonte_informada_sem_espacos(sessao_e_cliente):
    sessao, client = sessao_e_cliente
    r = client.post("/api/admin/programas/1/cotacao", json={"valor_brl": "16.50", "fonte": "  Balcão de Milhas  "}, headers=_cabecalho())
    assert r.status_code == 201
    assert r.json()["fonte"] == "Balcão de Milhas"
    # A tela calcula "há N dias" no fuso do navegador: a data precisa sair com fuso explícito.
    assert r.json()["vigente_desde"].endswith(("Z", "+00:00"))
    assert sessao.adicionados[0].fonte == "Balcão de Milhas"


@pytest.mark.parametrize("corpo", [{"valor_brl": "16.50"}, {"valor_brl": "16.50", "fonte": "   "}, {"valor_brl": "16.50", "fonte": None}])
def test_sem_fonte_fica_manual(sessao_e_cliente, corpo):
    sessao, client = sessao_e_cliente
    r = client.post("/api/admin/programas/1/cotacao", json=corpo, headers=_cabecalho())
    assert r.status_code == 201
    assert sessao.adicionados[0].fonte == "manual"


def test_fonte_longa_demais_422(sessao_e_cliente):
    _, client = sessao_e_cliente
    r = client.post("/api/admin/programas/1/cotacao", json={"valor_brl": "16.50", "fonte": "x" * 121}, headers=_cabecalho())
    assert r.status_code == 422
