"""
Isolamento da fonte de dados: endpoints não conhecem fornecedor.
"""
import sys
import time
import uuid
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.adapters import registry  # noqa: E402
from app.adapters.base import BaseAdapter, FonteErroHTTP, FonteTimeout  # noqa: E402
from app.config import settings  # noqa: E402
from app.schemas.trip import Trip  # noqa: E402


class _FonteFake(BaseAdapter):
    nome = "fake"
    erro: Exception | None = None

    async def buscar(self, req):
        return []

    async def detalhar_voos(self, origem, destino, data, cabine, programa):
        if self.erro:
            raise self.erro
        return [Trip(id="1", origem=origem.upper(), destino=destino.upper(), data=data, cabine=cabine,
                     milhas=1000, taxas_valor=1.0, taxas_moeda="USD", paradas=0)]


SECRET = "segredo-de-teste-com-tamanho-suficiente-32b"


def _cotador() -> dict:
    token = jwt.encode(
        {"sub": str(uuid.uuid4()), "aud": "authenticated", "role": "authenticated",
         "app_metadata": {"role": "cotador"}, "exp": int(time.time()) + 600},
        SECRET, algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def fake(monkeypatch):
    monkeypatch.setitem(registry._DISPONIVEIS, "fake", _FonteFake)
    monkeypatch.setattr(registry, "_cache", {})
    monkeypatch.setattr(settings, "fontes_disponibilidade", "fake")
    monkeypatch.setattr(settings, "upstash_redis_rest_url", "")
    monkeypatch.setattr(settings, "supabase_url", "")
    monkeypatch.setattr(settings, "supabase_jwt_secret", SECRET)
    import index
    return TestClient(index.app)


def test_trips_usa_fonte_configurada(fake):
    r = fake.get("/api/trips?origem=gru&destino=mia&data=2027-01-01", headers=_cotador())
    assert r.status_code == 200
    assert r.json()[0]["origem"] == "GRU"


@pytest.mark.parametrize("erro,status", [(FonteTimeout(), 504), (FonteErroHTTP(429), 429), (RuntimeError("x"), 502)])
def test_trips_traduz_erros_da_fonte(fake, monkeypatch, erro, status):
    monkeypatch.setattr(_FonteFake, "erro", erro)
    r = fake.get("/api/trips?origem=gru&destino=mia&data=2027-01-01", headers=_cotador())
    assert r.status_code == status
    assert "x" != r.json()["detail"]


def test_fonte_desconhecida_e_ignorada(monkeypatch):
    monkeypatch.setattr(settings, "fontes_disponibilidade", "nao_existe")
    assert registry.fontes_ativas() == []
    assert registry.fonte_detalhe() is None


def test_seats_aero_sem_chave_fica_inativo(monkeypatch):
    monkeypatch.setattr(registry, "_cache", {})
    monkeypatch.setattr(settings, "fontes_disponibilidade", "seats_aero")
    monkeypatch.setattr(settings, "seats_aero_api_key", "")
    assert registry.fontes_ativas() == []


def test_nenhum_endpoint_chama_fornecedor_direto():
    api_dir = Path(__file__).resolve().parents[1] / "app" / "api"
    for f in api_dir.glob("*.py"):
        texto = f.read_text(encoding="utf-8")
        assert "seats_aero_api_key" not in texto, f.name
        assert "seats_aero_base_url" not in texto, f.name


def test_referencia_de_cotacoes_fora_do_cron():
    from app.data.cotacoes_referencia import COTACOES_REFERENCIA
    assert len(COTACOES_REFERENCIA) == 21  # 20 do seed + delta
    cron = (Path(__file__).resolve().parents[1] / "app" / "api" / "cron.py").read_text(encoding="utf-8")
    assert "16.00" not in cron and "48.00" not in cron


def test_cron_aceita_get_da_vercel_e_continua_protegido(fake, monkeypatch):
    monkeypatch.setattr(settings, "cron_secret", "certo")
    assert fake.get("/api/cron/atualizar-cotacoes").status_code == 401
    assert fake.get("/api/cron/atualizar-cotacoes", headers={"Authorization": "Bearer errado"}).status_code == 401
