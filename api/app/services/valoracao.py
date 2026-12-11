"""
Valoração de ofertas: converte milhas → R$ usando cotação do milheiro e PTAX.

A query de cotações busca TODOS os programas de uma vez e o resultado fica
em Redis (5 min) e em memória como fallback. Tabelas no schema `metatravel`.
"""
import time
from decimal import Decimal

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.milhas import SCHEMA
from app.schemas.oferta import Oferta
from app.services.cache import cache_get, cache_set
from app.services.ptax import get_ptax_brl

_REDIS_KEY = "cotacoes:vigor:v2"  # v2: só programas ativos
_REDIS_TTL = 300  # 5 minutos

# Cache em memória: usa dict mutável para evitar 'global' em async
_mem: dict = {"cotacoes": {}, "ts": 0.0}
_MEM_TTL = 300


async def _cotacoes_vigentes(session: AsyncSession) -> dict[str, Decimal]:
    """
    Retorna {slug: cotacao_brl} para todos os programas com cotação.
    Ordem: memória → Redis → DB.
    """
    agora = time.monotonic()

    # 1. Memória recente
    if _mem["cotacoes"] and (agora - _mem["ts"]) < _MEM_TTL:
        return dict(_mem["cotacoes"])

    # 2. Redis
    cached = await cache_get(_REDIS_KEY)
    if cached:
        result = {k: Decimal(str(v)) for k, v in cached.items()}
        _mem["cotacoes"] = result
        _mem["ts"] = agora
        return dict(result)

    # 3. DB
    sql = text(f"""
        SELECT DISTINCT ON (p.slug)
               p.slug,
               c.valor_brl
        FROM   {SCHEMA}.programas_milhas p
        JOIN   {SCHEMA}.cotacoes_milheiro c ON c.programa_id = p.id
        WHERE  p.ativo
        ORDER  BY p.slug, c.vigente_desde DESC
    """)
    try:
        rows = (await session.execute(sql)).all()
    except Exception as exc:
        print(f"[valoracao] erro ao buscar cotações do DB: {exc}")
        return dict(_mem["cotacoes"])

    result = {slug: Decimal(str(valor)) for slug, valor in rows}

    await cache_set(_REDIS_KEY, {k: str(v) for k, v in result.items()}, ttl=_REDIS_TTL)
    _mem["cotacoes"] = result
    _mem["ts"] = agora

    return dict(result)


def faixa_valor(o: Oferta) -> int:
    """
    Faixa de comparação do valor em R$ (mesma regra da tela, `compararOpcoes`):
    0 = total completo; 1 = valor parcial (custo sem a taxa, que a fonte não informa,
    ex.: Livelo); 2 = sem valor em R$. Parcial nunca vence completo.
    """
    if o.custo_total_brl is None:
        return 2
    return 0 if o.taxas_informadas else 1


def chave_valor(o: Oferta) -> tuple:
    """Ordem por valor: faixa, depois R$ (sem valor: 0, só a milhagem desempata quem usar)."""
    faixa = faixa_valor(o)
    return (faixa, o.custo_total_brl if faixa < 2 else Decimal(0))


async def valorar_ofertas(session: AsyncSession, ofertas: list[Oferta]) -> list[Oferta]:
    """Preenche custo_total_brl em cada oferta e retorna ordenado por R$ asc (completos, parciais, sem valor)."""
    cotacoes = await _cotacoes_vigentes(session)

    moedas_necessarias = {o.taxas_moeda for o in ofertas if o.taxas_moeda != "BRL"}
    ptax: dict[str, Decimal] = {}
    for moeda in moedas_necessarias:
        try:
            ptax[moeda] = await get_ptax_brl(moeda)
        except Exception as exc:
            print(f"[valoracao] PTAX {moeda} indisponível: {exc}")

    for oferta in ofertas:
        cotacao = cotacoes.get(oferta.programa)
        if cotacao is None:
            continue

        custo_milhas = (Decimal(oferta.milhas) / Decimal(1000)) * cotacao

        if oferta.taxas_moeda == "BRL":
            taxas_brl = oferta.taxas_valor
        else:
            taxa_cambio = ptax.get(oferta.taxas_moeda)
            if taxa_cambio is None:
                # Sem câmbio não há como somar a taxa: deixa o total vazio em vez
                # de mostrar um preço menor do que o real.
                oferta.cotacao_milheiro_brl = cotacao
                continue
            taxas_brl = oferta.taxas_valor * taxa_cambio

        oferta.cotacao_milheiro_brl = cotacao
        oferta.taxas_brl = taxas_brl.quantize(Decimal("0.01"))
        oferta.custo_total_brl = (custo_milhas + taxas_brl).quantize(Decimal("0.01"))

    ofertas.sort(key=chave_valor)
    return ofertas
