"""
Seleção das fontes de disponibilidade ativas.

FONTES_DISPONIBILIDADE (env) = nomes separados por vírgula, na ordem de
prioridade. Default: "seats_aero". O primeiro adapter configurado da lista
atende o detalhe de voos (GET /api/trips); todos atendem a busca.
"""
from app.adapters.base import BaseAdapter
from app.adapters.seats_aero import SeatsAeroAdapter
from app.config import settings

# Registre aqui novos adapters (ex.: "moblix": MoblixAdapter)
_DISPONIVEIS: dict[str, type[BaseAdapter]] = {
    "seats_aero": SeatsAeroAdapter,
}

_cache: dict[str, BaseAdapter] = {}


def _instancia(nome: str) -> BaseAdapter | None:
    cls = _DISPONIVEIS.get(nome)
    if cls is None:
        print(f"[registry] fonte desconhecida em FONTES_DISPONIBILIDADE: {nome}")
        return None
    if nome not in _cache:
        _cache[nome] = cls()
    return _cache[nome]


def fontes_ativas() -> list[BaseAdapter]:
    nomes = [n.strip() for n in settings.fontes_disponibilidade.split(",") if n.strip()]
    adapters = [a for a in (_instancia(n) for n in nomes) if a is not None]
    return [a for a in adapters if a.configurado()]


def fonte_detalhe() -> BaseAdapter | None:
    ativas = fontes_ativas()
    return ativas[0] if ativas else None
