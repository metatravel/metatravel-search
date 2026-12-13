import asyncio
from typing import Optional
from uuid import UUID
from contextlib import suppress

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import require_cotador
from app.database import AsyncSessionLocal, get_session
from app.models.milhas import BuscaLog, BuscaResultado
from app.schemas.busca import BuscaRequest, BuscaResponse
from app.services.orquestrador import buscar_passagens

router = APIRouter()

# Log + resultado (pode ter alguns MB): mais folga que só o log, sem passar do limite da função.
LOG_TIMEOUT_S = 8


async def _gravar_log(
    req: BuscaRequest,
    user_id: Optional[UUID],
    resposta: BuscaResponse,
) -> None:
    """Grava buscas_log e, em seguida, o resultado completo (buscas_resultado).

    Sessão própria — não depende da sessão da request. O log é confirmado primeiro:
    se o resultado (que pode ter alguns MB) falhar, a linha do histórico continua.
    """
    async with AsyncSessionLocal() as session:
        log = BuscaLog(
            user_id=user_id,
            origem=req.origem,
            destino=req.destino,
            data_ida=req.data_ida,
            data_volta=req.data_volta,
            cabine=req.cabine.value,
            total_ofertas=len(resposta.ofertas),
        )
        session.add(log)
        try:
            await session.commit()
        except Exception as exc:
            print(f"[busca_log] erro ao gravar: {exc}")
            return
        try:
            session.add(
                BuscaResultado(
                    busca_id=log.id,
                    user_id=user_id,
                    resposta=resposta.model_dump(mode="json"),
                )
            )
            await session.commit()
        except Exception as exc:
            print(f"[busca_resultado] erro ao gravar: {exc}")


@router.post("/api/busca", response_model=BuscaResponse)
async def busca(
    req: BuscaRequest,
    session: AsyncSession = Depends(get_session),
    user_id: UUID = Depends(require_cotador),
) -> BuscaResponse:
    resultado = await buscar_passagens(req, session)
    if not resultado.cache_hit and not resultado.fontes_consultadas:
        raise HTTPException(
            status_code=503,
            detail="Nenhuma fonte de disponibilidade configurada. Avise o administrador.",
        )

    resposta = BuscaResponse(
        origem=req.origem,
        destino=req.destino,
        data_ida=req.data_ida,
        data_fim=req.data_fim,
        data_volta=req.data_volta,
        data_volta_fim=req.data_volta_fim,
        cabine=req.cabine,
        total=len(resultado.ofertas),
        cache_hit=resultado.cache_hit,
        fontes_consultadas=resultado.fontes_consultadas,
        fontes_com_falha=resultado.fontes_com_falha,
        fontes_truncadas=resultado.fontes_truncadas,
        ofertas=resultado.ofertas,
    )

    # Grava o log (e o resultado) antes de responder: em serverless uma task solta pode
    # nunca rodar. Falha na gravação não derruba a busca.
    if not resultado.cache_hit:
        with suppress(Exception):
            await asyncio.wait_for(_gravar_log(req, user_id, resposta), timeout=LOG_TIMEOUT_S)

    return resposta
