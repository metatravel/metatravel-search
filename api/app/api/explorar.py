"""
Explorar destinos (POST /api/explorar) e regiões curadas (GET /api/regioes).
A fonte de dados fica atrás de app.adapters; este módulo não conhece fornecedor.
"""
import asyncio
import logging
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import require_cotador
from app.data.regioes import REGIOES
from app.database import AsyncSessionLocal, get_session
from app.models.milhas import BuscaLog
from app.schemas.explorar import AeroportoRegiaoOut, ExplorarRequest, ExplorarResponse, RegiaoOut
from app.services.explorar import (
    MSG_COTA_BAIXA,
    CotaInsuficiente,
    PrazoEsgotado,
    explorar_destinos,
    prazo_final,
    programas_desconhecidos,
    segundos_ate_reset_cota,
)

router = APIRouter()
logger = logging.getLogger(__name__)

_LOG_TIMEOUT_MAX_S = 5.0

# Dado estático: monta uma vez por instância.
_REGIOES_OUT: list[RegiaoOut] = [
    RegiaoOut(
        slug=r.slug,
        nome=r.nome,
        aeroportos=[AeroportoRegiaoOut(iata=a.iata, cidade=a.cidade, pais=a.pais) for a in r.aeroportos],
    )
    for r in REGIOES.values()
]


@router.get("/api/regioes", response_model=list[RegiaoOut])
async def listar_regioes(response: Response) -> list[RegiaoOut]:
    """Regiões curadas para o explorar (público, sem auth)."""
    response.headers["Cache-Control"] = "public, max-age=3600"
    return _REGIOES_OUT


async def _gravar_log(req: ExplorarRequest, user_id: Optional[UUID], total: int) -> None:
    """Grava buscas_log em sessão própria — não depende da sessão da request."""
    async with AsyncSessionLocal() as session:
        log = BuscaLog(
            user_id=user_id,
            origem=",".join(req.origens),
            destino=req.regiao or ",".join(req.destinos or []),
            data_ida=req.data_ida,
            data_volta=None,
            cabine=req.cabine.value,
            total_ofertas=total,
        )
        session.add(log)
        await session.commit()  # falha sobe para o endpoint, que registra e segue


@router.post("/api/explorar", response_model=ExplorarResponse)
async def explorar(
    req: ExplorarRequest,
    session: AsyncSession = Depends(get_session),
    user_id: UUID = Depends(require_cotador),
) -> ExplorarResponse:
    loop = asyncio.get_running_loop()
    inicio = loop.time()  # o prazo total (PRAZO_TOTAL_S) conta daqui
    if req.programas:
        desconhecidos = await programas_desconhecidos(req.programas, session)
        if desconhecidos:
            raise HTTPException(status_code=422, detail=f"programa desconhecido: {', '.join(desconhecidos)}")
    try:
        resultado = await explorar_destinos(req, session, inicio=inicio)
    except CotaInsuficiente:
        raise HTTPException(
            status_code=429,
            detail=MSG_COTA_BAIXA,
            headers={"Retry-After": str(segundos_ate_reset_cota())},
        )
    except PrazoEsgotado as exc:
        raise HTTPException(status_code=504, detail=str(exc))
    if not resultado.cache_hit and not resultado.fontes_consultadas:
        raise HTTPException(
            status_code=503,
            detail="Nenhuma fonte de disponibilidade configurada. Avise o administrador.",
        )

    # Grava o log antes de responder: em serverless uma task solta pode nunca rodar.
    # Cabe no prazo total (com 1 s de folga) ou é pulado; falha não derruba a exploração.
    if not resultado.cache_hit:
        timeout_log = min(_LOG_TIMEOUT_MAX_S, prazo_final(inicio) - loop.time() - 1.0)
        if timeout_log <= 0:
            logger.warning("[explorar] log em buscas_log pulado: sem tempo no prazo total")
        else:
            try:
                await asyncio.wait_for(_gravar_log(req, user_id, resultado.total_ofertas), timeout=timeout_log)
            except Exception as exc:  # noqa: BLE001
                logger.warning("[explorar] log em buscas_log falhou (%s): %s", type(exc).__name__, exc)

    return ExplorarResponse(
        origens=req.origens,
        regiao=req.regiao,
        destinos_consultados=resultado.destinos_consultados,
        data_ida=req.data_ida,
        data_fim=req.data_fim,
        cabine=req.cabine,
        cache_hit=resultado.cache_hit,
        fontes_consultadas=resultado.fontes_consultadas,
        fontes_com_falha=resultado.fontes_com_falha,
        fontes_truncadas=resultado.fontes_truncadas,
        cota_restante=resultado.cota_restante,
        destinos=resultado.destinos,
    )
