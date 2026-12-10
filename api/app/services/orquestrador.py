"""
Orquestra a busca: cache → fontes em paralelo → valoração → (opcional) Duffel.

Cada fonte tem o próprio timeout (BaseAdapter.timeout_s). Uma fonte lenta ou
fora do ar não derruba a busca: ela entra em `fontes_com_falha` e o resultado
segue com o que as outras trouxeram. Resultado parcial não vai para o cache.
"""
import asyncio
import hashlib
import logging
from dataclasses import dataclass, field

from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.base import BaseAdapter, ResultadoFonte
from app.adapters.registry import fontes_ativas
from app.schemas.busca import BuscaRequest
from app.schemas.oferta import Oferta
from app.services.cache import cache_get, cache_set
from app.services.cash_enrichment import enriquecer_com_cash
from app.services.valoracao import valorar_ofertas

logger = logging.getLogger(__name__)

CACHE_TTL_S = 900
# Versão do formato gravado no cache; mudar o formato = mudar a versão (evita
# servir entrada antiga incompatível).
_CACHE_VERSAO = "v3"


@dataclass
class ResultadoBusca:
    ofertas: list[Oferta]
    cache_hit: bool = False
    fontes_consultadas: list[str] = field(default_factory=list)
    fontes_com_falha: list[str] = field(default_factory=list)
    fontes_truncadas: list[str] = field(default_factory=list)


def _cache_key(req: BuscaRequest) -> str:
    programas_str = ",".join(sorted(req.programas)) if req.programas else ""
    payload = (
        f"{req.origem}:{req.destino}:{req.data_ida}:{req.data_fim_efetiva}:{req.cabine}:"
        f"{req.adultos}:{programas_str}:{int(req.enriquecer_cash)}"
    )
    digest = hashlib.sha256(payload.encode()).hexdigest()[:16]
    return f"busca:{_CACHE_VERSAO}:{digest}"


def _serialize(ofertas: list[Oferta]) -> list[dict]:
    return [o.model_dump(mode="json") for o in ofertas]


def _deserialize(data: list[dict]) -> list[Oferta]:
    return [Oferta.model_validate(d) for d in data]


def _ler_cache(cached: object) -> ResultadoBusca | None:
    """Entrada de cache em formato inesperado ou corrompida conta como miss."""
    if not isinstance(cached, dict) or not isinstance(cached.get("ofertas"), list):
        return None
    fontes = cached.get("fontes_consultadas")
    if not isinstance(fontes, list) or not fontes or not all(isinstance(f, str) for f in fontes):
        return None
    try:
        truncadas = cached.get("fontes_truncadas") or []
        return ResultadoBusca(
            ofertas=_deserialize(cached["ofertas"]),
            cache_hit=True,
            fontes_consultadas=list(fontes),
            fontes_truncadas=[t for t in truncadas if isinstance(t, str)],
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("[orquestrador] cache inválido, ignorando: %s", exc)
        return None


async def _buscar_em(adapter: BaseAdapter, req: BuscaRequest) -> ResultadoFonte | Exception:
    """Roda uma fonte com o timeout dela; devolve a exceção em vez de levantar."""
    try:
        r = await asyncio.wait_for(adapter.buscar(req), timeout=adapter.timeout_s)
        return r if isinstance(r, ResultadoFonte) else ResultadoFonte(ofertas=list(r))
    except asyncio.TimeoutError:
        return TimeoutError(f"{adapter.nome}: sem resposta em {adapter.timeout_s:.0f}s")
    except Exception as exc:  # noqa: BLE001 — a falha é registrada, não propagada
        return exc


async def buscar_passagens(req: BuscaRequest, session: AsyncSession) -> ResultadoBusca:
    key = _cache_key(req)

    cached = await cache_get(key)
    if cached is not None:
        resultado = _ler_cache(cached)
        if resultado is not None:
            return resultado

    adapters = fontes_ativas()
    if not adapters:
        # Sem fonte configurada não há busca; não cacheia para não esconder a
        # correção de configuração por 15 minutos.
        logger.error("[orquestrador] nenhuma fonte de disponibilidade configurada")
        return ResultadoBusca(ofertas=[], fontes_consultadas=[], fontes_com_falha=[])
    logger.info("[orquestrador] busca %s->%s %s via %s", req.origem, req.destino, req.data_ida,
                [a.nome for a in adapters])

    resultados = await asyncio.gather(*(_buscar_em(a, req) for a in adapters))

    todas: list[Oferta] = []
    com_falha: list[str] = []
    truncadas: list[str] = []
    for adapter, resultado in zip(adapters, resultados):
        if isinstance(resultado, Exception):
            logger.warning("[orquestrador] fonte %s falhou: %s", adapter.nome, resultado)
            com_falha.append(adapter.nome)
            continue
        if resultado.truncado:
            truncadas.append(adapter.nome)
        if resultado.falha_parcial:
            # Erro no meio da paginação: aproveita o que veio, mas conta como falha
            # (não vai para o cache e a tela avisa que pode estar incompleto).
            logger.warning("[orquestrador] fonte %s respondeu parcialmente", adapter.nome)
            com_falha.append(adapter.nome)
        todas.extend(resultado.ofertas)

    # Filtra por programas se o usuário especificou
    if req.programas:
        slugs = set(req.programas)
        todas = [o for o in todas if o.programa in slugs]

    todas = await valorar_ofertas(session, todas)

    if req.enriquecer_cash:
        todas = await enriquecer_com_cash(todas, adultos=req.adultos)

    consultadas = [a.nome for a in adapters]
    logger.info("[orquestrador] concluido total=%d falhas=%s", len(todas), com_falha)

    # Só guarda em cache resultado completo: parcial seria servido por 15 min como se fosse tudo
    if not com_falha:
        await cache_set(
            key,
            {"ofertas": _serialize(todas), "fontes_consultadas": consultadas, "fontes_truncadas": truncadas},
            ttl=CACHE_TTL_S,
        )

    return ResultadoBusca(
        ofertas=todas,
        cache_hit=False,
        fontes_consultadas=consultadas,
        fontes_com_falha=com_falha,
        fontes_truncadas=truncadas,
    )
