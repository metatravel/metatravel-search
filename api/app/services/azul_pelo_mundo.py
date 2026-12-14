"""
Azul Pelo Mundo: link da busca exata e estimativa da tarifa de parceiro (United e Copa).

O seats.aero não traz a Azul para voos de parceiros. Calibração de 14/12/2026, com
20 buscas no Azul Pelo Mundo saindo do Brasil:

- Quando Aeroplan ou LifeMiles mostram vaga saver em voo United (UA) ou Copa (CM)
  na data, o Azul Pelo Mundo mostrou a tarifa baixa de parceiro em 13 de 13 casos.
  O sinal vindo só do programa United errou 1 de 2 (GRU→MCO) e fica de fora.
- United para os EUA: 99.000 pontos na econômica (4 de 4), taxa ≈ R$ 175.
- Copa: depende do destino, não da origem brasileira. PTY 78.500 (6 de 6, de
  GRU/GIG/BSB/CNF/MAO/POA), SJO 68.000, MIA e IAD 79.500, ORD 91.000. Taxa até
  PTY ≈ R$ 76. Subiu 1.000 pontos em poucos dias (acompanha câmbio).
- Sem vaga saver aparece a tarifa cheia (177 mil a 850 mil): nada é estimado.

Os pontos ficam na tabela `metatravel.tarifas_azul_parceiros`, editável na Administração
(cia, destino, cabine). O destino é um aeroporto (IATA) ou um país (ISO de 2 letras, ex.:
US); o aeroporto vale antes do país. Sem linha para a combinação, nada é estimado.

A oferta estimada sai com `estimada=True` e `taxas_informadas=False` (a tela mostra
"+ taxas" e a põe depois dos totais completos). O link leva à busca exata no Azul
Pelo Mundo, onde o agente confere voo, pontos e taxa antes de cotar.
"""
import logging
import re
import time
from datetime import date
from decimal import Decimal
from functools import lru_cache
from typing import Iterable, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.data.aeroportos import dados_iata
from app.models.milhas import TarifaAzulParceiro
from app.schemas.oferta import Cabine, Oferta
from app.services.cache import cache_delete, cache_get, cache_set

logger = logging.getLogger(__name__)

FONTE_ESTIMATIVA = "estimativa_azul_pelo_mundo"
PROGRAMA_AZUL = "azul"

# Programas cuja vaga em UA/CM indica tarifa saver de parceiro: Aeroplan e LifeMiles só
# vendem voo de parceiro Star Alliance com vaga saver. O seats.aero informa as cias por
# cabine e dia (campo agregado, não por voo); a calibração usou exatamente esse sinal.
# O programa United fica de fora: nele a UA tem preço dinâmico, sem relação com saver.
PROGRAMAS_SINAL = frozenset({"aeroplan", "lifemiles"})

CIAS_PARCEIRAS = ("UA", "CM")
CABINES_ESTIMADAS = (Cabine.ECONOMICA.value, Cabine.EXECUTIVA.value)

# (cia, destino, cabine) → pontos
Tabela = dict[tuple[str, str, str], int]

# Calibração de 14/12/2026. Vale só quando o banco não responde (e é a semente da tabela).
TARIFAS_CALIBRADAS: Tabela = {
    ("UA", "US", "economica"): 99_000,
    ("CM", "PTY", "economica"): 78_500,
    ("CM", "SJO", "economica"): 68_000,
    ("CM", "MIA", "economica"): 79_500,
    ("CM", "IAD", "economica"): 79_500,
    ("CM", "ORD", "economica"): 91_000,
}

_REDIS_KEY = "tarifas_azul:v1"
_TTL_S = 300
_mem: dict = {"tabela": None, "ts": 0.0}

_BASE_URL = "https://azulpelomundo.voeazul.com.br/flights/OW"
_IATA = re.compile(r"^[A-Z]{3}$")
_CABINE_URL = {
    Cabine.ECONOMICA: "ECONOMY",
    Cabine.PREMIUM_ECONOMICA: "ECONOMY",
    Cabine.EXECUTIVA: "BUSINESS",
    Cabine.PRIMEIRA: "BUSINESS",
}


@lru_cache(maxsize=4096)
def _pais(iata: str) -> Optional[str]:
    aeroporto = dados_iata().get(iata.upper())
    pais = aeroporto.get("country") if aeroporto else None
    return pais or None


@lru_cache(maxsize=1)
def _paises_conhecidos() -> frozenset[str]:
    return frozenset(a.get("country") for a in dados_iata().values() if a.get("country"))


def pais_do_destino(destino: str) -> Optional[str]:
    """País de um destino da tabela: o do aeroporto (IATA) ou o próprio código (ISO)."""
    d = destino.upper()
    if len(d) == 3:
        return _pais(d)
    return d if d in _paises_conhecidos() else None


def eh_internacional(origem: str, destino: str) -> bool:
    """Países diferentes. Aeroporto desconhecido não conta como internacional."""
    po, pd = _pais(origem), _pais(destino)
    return po is not None and pd is not None and po != pd


def url_azul_pelo_mundo(origem: str, destino: str, data: date, cabine: Cabine | str) -> Optional[str]:
    """Busca só ida, 1 adulto, na cabine pedida (premium vira econômica; primeira, executiva)."""
    o, d = origem.upper(), destino.upper()
    if not _IATA.match(o) or not _IATA.match(d):
        return None
    try:
        cab = _CABINE_URL[Cabine(cabine)]
    except ValueError:
        return None
    return f"{_BASE_URL}/{o}/{d}/-/-/{data.isoformat()}/-/1/0/0/0/0/ALL/F/{cab}/-/-/-/-/A/-"


# ── Tabela de pontos (banco → Redis/memória, 5 min) ──────────────────────────

def _de_lista(linhas: Iterable) -> Tabela:
    return {(str(c), str(d), str(cab)): int(p) for c, d, cab, p in linhas}


async def tarifas_vigentes(session: AsyncSession) -> Tabela:
    """Tabela de pontos. Memória → Redis → banco; banco fora do ar usa a última lida ou a calibração."""
    agora = time.monotonic()
    if _mem["tabela"] is not None and agora - _mem["ts"] < _TTL_S:
        return dict(_mem["tabela"])

    cached = await cache_get(_REDIS_KEY)
    if isinstance(cached, list):
        try:
            tabela = _de_lista(cached)
            _mem.update(tabela=tabela, ts=agora)
            return dict(tabela)
        except (TypeError, ValueError):
            pass  # formato inesperado: relê do banco

    try:
        stmt = select(TarifaAzulParceiro.cia, TarifaAzulParceiro.destino, TarifaAzulParceiro.cabine,
                      TarifaAzulParceiro.pontos)
        tabela = _de_lista((await session.execute(stmt)).all())
    except Exception as exc:  # noqa: BLE001
        logger.warning("[azul_pelo_mundo] tabela indisponível, usando a anterior/calibrada: %s", exc)
        # A mesma sessão segue para a valoração: transação abortada derrubaria a próxima consulta.
        try:
            await session.rollback()
        except Exception as exc_rb:  # noqa: BLE001
            logger.warning("[azul_pelo_mundo] rollback após falha: %s", exc_rb)
        return dict(_mem["tabela"] if _mem["tabela"] is not None else TARIFAS_CALIBRADAS)

    await cache_set(_REDIS_KEY, [[c, d, cab, p] for (c, d, cab), p in tabela.items()], ttl=_TTL_S)
    _mem.update(tabela=tabela, ts=agora)
    return dict(tabela)


async def invalidar_tarifas() -> None:
    """Depois de editar a tabela: esta instância relê já; as outras, quando a cópia local vencer (até 5 min)."""
    _mem.update(tabela=None, ts=0.0)
    await cache_delete(_REDIS_KEY)


def pontos_da_tabela(tabela: Tabela, cia: str, destino: str, cabine: str) -> Optional[int]:
    """Aeroporto antes do país."""
    pontos = tabela.get((cia, destino, cabine))
    if pontos is not None:
        return pontos
    pais = _pais(destino)
    return tabela.get((cia, pais, cabine)) if pais else None


# ── Estimativa ────────────────────────────────────────────────────────────────

def _estimativa(o: Oferta, tabela: Tabela) -> Optional[tuple[int, int, str]]:
    """(pontos, paradas, cia) estimados a partir de uma oferta-sinal; None se ela não é sinal."""
    if o.estimada or o.programa not in PROGRAMAS_SINAL or o.cabine.value not in CABINES_ESTIMADAS:
        return None
    if _pais(o.origem) != "BR" or _pais(o.destino) in (None, "BR"):
        return None
    cias = set(o.cias_operadoras or ())
    candidatos: list[tuple[int, int, str]] = []
    for cia in CIAS_PARCEIRAS:
        if cia in cias:
            pontos = pontos_da_tabela(tabela, cia, o.destino, o.cabine.value)
            if pontos is not None:
                candidatos.append((pontos, o.paradas, cia))
    return min(candidatos) if candidatos else None


def estimar_ofertas_azul(ofertas: Iterable[Oferta], tabela: Optional[Tabela] = None) -> list[Oferta]:
    """Uma oferta estimada por (sentido, data, origem, destino, cabine) com sinal; a menor, se houver mais de uma."""
    tabela = TARIFAS_CALIBRADAS if tabela is None else tabela
    melhores: dict[tuple, Oferta] = {}
    for o in ofertas:
        est = _estimativa(o, tabela)
        if est is None:
            continue
        pontos, paradas, cia = est
        chave = (o.sentido, o.data_ida, o.origem, o.destino, o.cabine)
        atual = melhores.get(chave)
        if atual is not None:
            mesma = (atual.milhas, atual.paradas, atual.cia_aerea) == (pontos, paradas, cia)
            if mesma:
                # Outro sinal da mesma estimativa: vale a visita mais recente.
                if o.atualizado_em > atual.atualizado_em:
                    atual.atualizado_em = o.atualizado_em
                continue
            if (atual.milhas, atual.paradas) <= (pontos, paradas):
                continue
        # A data é a do sinal que sustenta esta estimativa, não a de outra cia.
        melhores[chave] = Oferta(
            origem=o.origem,
            destino=o.destino,
            data_ida=o.data_ida,
            data_volta=o.data_volta,
            sentido=o.sentido,
            cia_aerea=cia,
            cabine=o.cabine,
            paradas=paradas,
            programa=PROGRAMA_AZUL,
            milhas=pontos,
            taxas_moeda="BRL",
            taxas_valor=Decimal("0"),
            taxas_informadas=False,
            link_reserva=url_azul_pelo_mundo(o.origem, o.destino, o.data_ida, o.cabine),
            fonte=FONTE_ESTIMATIVA,
            cias_operadoras=[cia],
            estimada=True,
            internacional=True,
            atualizado_em=o.atualizado_em,
        )
    return list(melhores.values())


def marcar_internacional(ofertas: Iterable[Oferta]) -> None:
    for o in ofertas:
        o.internacional = eh_internacional(o.origem, o.destino)
