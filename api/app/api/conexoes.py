"""
Conexões em bilhete separado (POST /api/conexoes): voo direto × origem→HUB + HUB→destino.
A fonte de dados fica atrás de app.adapters; este módulo não conhece fornecedor.
Contrato: docs/contrato-conexoes.md.
"""
import asyncio
import logging
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import require_cotador
from app.database import AsyncSessionLocal, get_session
from app.models.milhas import BuscaLog
from app.schemas.conexoes import ConexoesRequest, ConexoesResponse
from app.services.conexoes import (
    CotaInsuficiente,
    HubsIndisponiveis,
    PrazoEsgotado,
    comparar_conexoes,
    hubs_out,
)
from app.services.explorar import MSG_COTA_BAIXA, prazo_final, programas_desconhecidos, segundos_ate_reset_cota

router = APIRouter()
logger = logging.getLogger(__name__)

_LOG_TIMEOUT_MAX_S = 5.0


async def _gravar_log(req: ConexoesRequest, user_id: Optional[UUID], total: int) -> None:
    """Grava buscas_log em sessão própria — não depende da sessão da request."""
    async with AsyncSessionLocal() as session:
        log = BuscaLog(
            user_id=user_id,
            origem=",".join(req.origens),
            destino=req.destino,
            data_ida=req.data_ida,
            data_volta=None,
            cabine=req.cabine.value,
            total_ofertas=total,
        )
        session.add(log)
        await session.commit()  # falha sobe para o endpoint, que registra e segue


@router.post("/api/conexoes", response_model=ConexoesResponse)
async def conexoes(
    req: ConexoesRequest,
    session: AsyncSession = Depends(get_session),
    user_id: UUID = Depends(require_cotador),
) -> ConexoesResponse:
    loop = asyncio.get_running_loop()
    inicio = loop.time()  # o prazo total (PRAZO_TOTAL_S do explorar) conta daqui
    if req.programas:
        desconhecidos = await programas_desconhecidos(req.programas, session)
        if desconhecidos:
            raise HTTPException(status_code=422, detail=f"programa desconhecido: {', '.join(desconhecidos)}")
    try:
        resultado = await comparar_conexoes(req, session, inicio=inicio)
    except HubsIndisponiveis as exc:
        raise HTTPException(status_code=422, detail=str(exc))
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
    # Cabe no prazo total (com 1 s de folga) ou é pulado; falha não derruba a comparação.
    if not resultado.cache_hit:
        timeout_log = min(_LOG_TIMEOUT_MAX_S, prazo_final(inicio) - loop.time() - 1.0)
        if timeout_log <= 0:
            logger.warning("[conexoes] log em buscas_log pulado: sem tempo no prazo total")
        else:
            try:
                await asyncio.wait_for(_gravar_log(req, user_id, resultado.total_ofertas), timeout=timeout_log)
            except Exception as exc:  # noqa: BLE001
                logger.warning("[conexoes] log em buscas_log falhou (%s): %s", type(exc).__name__, exc)

    return ConexoesResponse(
        origens=req.origens,
        destino=req.destino,
        data_ida=req.data_ida,
        data_fim=req.data_fim,
        cabine=req.cabine,
        dias_conexao=req.dias_conexao,
        hubs=hubs_out(resultado.hubs),
        direto_por_data=resultado.direto_por_data,
        melhor_direto=resultado.melhor_direto,
        combinacoes=resultado.combinacoes,
        fontes_com_falha=resultado.fontes_com_falha,
        truncado=resultado.truncado,
        antigas_descartadas=resultado.antigas_descartadas,
        cache_hit=resultado.cache_hit,
        cota_restante=resultado.cota_restante,
    )
