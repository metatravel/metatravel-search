"""
Cotações de câmbio para uso interno (valoracao, cash_enrichment).

Ordem de tentativa:
  1. Redis cache (24h)
  2. AwesomeAPI (economia.awesomeapi.com.br) — gratuita, sem chave, sem restrição de dia útil
  3. BCB PTAX período (últimos 7 dias) — fallback quando AwesomeAPI falha
  4. Último valor em memória (dentro da mesma instância)
"""
import logging
from datetime import date, timedelta
from decimal import Decimal
from typing import Optional

import httpx

from app.services.cache import cache_get, cache_set

logger = logging.getLogger(__name__)

_AWESOME_URL = "https://economia.awesomeapi.com.br/json/last/{moeda}-BRL"
_BCB_URL = (
    "https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/"
    "CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)"
)

_ultimo_conhecido: dict[str, Decimal] = {}


def _redis_key(moeda: str) -> str:
    return f"ptax:{moeda}:latest"


async def _fetch_awesome(moeda: str) -> Optional[Decimal]:
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(_AWESOME_URL.format(moeda=moeda))
            resp.raise_for_status()
            data = resp.json()
            chave = f"{moeda}BRL"
            if chave in data:
                ask = Decimal(str(data[chave]["ask"]))
                if ask > 0:
                    return ask
    except Exception as exc:
        logger.warning("[ptax] AwesomeAPI %s: %s", moeda, exc)
    return None


async def _fetch_bcb(moeda: str) -> Optional[Decimal]:
    hoje = date.today().strftime("%m-%d-%Y")
    semana = (date.today() - timedelta(days=7)).strftime("%m-%d-%Y")
    # O Olinda (OData) não aceita '+' como espaço no $orderby (httpx codificaria
    # assim via params=), por isso a URL é montada à mão com %20.
    url = (
        f"{_BCB_URL}?%40moeda=%27{moeda}%27&%40dataInicial=%27{semana}%27"
        f"&%40dataFinalCotacao=%27{hoje}%27&%24top=1&%24orderby=dataHoraCotacao%20desc"
        f"&%24format=json&%24select=cotacaoVenda"
    )
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            items = resp.json().get("value", [])
            if items:
                v = Decimal(str(items[0]["cotacaoVenda"]))
                if v > 0:
                    return v
    except Exception as exc:
        logger.warning("[ptax] BCB %s: %s", moeda, exc)
    return None


async def get_ptax_brl(moeda: str) -> Decimal:
    """Retorna cotação de venda da moeda em BRL. Nunca retorna None — levanta ValueError se tudo falhar."""
    if moeda == "BRL":
        return Decimal("1")

    key = _redis_key(moeda)

    # 1. Redis cache
    cached = await cache_get(key)
    if cached is not None:
        return Decimal(str(cached))

    # 2. AwesomeAPI (primário — sem restrição de dia útil)
    valor = await _fetch_awesome(moeda)
    if valor is not None:
        await cache_set(key, str(valor), ttl=86400)
        _ultimo_conhecido[moeda] = valor
        return valor

    logger.warning("[ptax] AwesomeAPI falhou para %s, tentando BCB", moeda)

    # 3. BCB período (últimos 7 dias)
    valor = await _fetch_bcb(moeda)
    if valor is not None:
        await cache_set(key, str(valor), ttl=86400)
        _ultimo_conhecido[moeda] = valor
        return valor

    logger.warning("[ptax] BCB falhou para %s", moeda)

    # 4. Último valor em memória
    if moeda in _ultimo_conhecido:
        return _ultimo_conhecido[moeda]

    # 5. Fallback: lê do cache do /api/cotacoes (populado pelo frontend)
    cotacoes_cache = await cache_get("cotacoes:frontend:v2")
    if cotacoes_cache and moeda in cotacoes_cache:
        taxa_com_spread = Decimal(str(cotacoes_cache[moeda]))
        valor = (taxa_com_spread / Decimal("1.04")).quantize(Decimal("0.0001"))
        # Valor derivado (turismo ÷ spread): serve para esta resposta, mas não vai
        # para o cache como se fosse PTAX, senão fica 24 h mascarando a falha.
        logger.info("[ptax] usando cotacoes:frontend:v2 para %s: %s", moeda, valor)
        return valor

    raise ValueError(f"Não foi possível obter cotação para {moeda}")
