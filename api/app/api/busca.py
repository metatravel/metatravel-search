import asyncio
from typing import Optional
from uuid import UUID
from contextlib import suppress

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import require_cotador
from app.database import AsyncSessionLocal, get_session
from app.models.milhas import BuscaLog
from app.schemas.busca import BuscaRequest, BuscaResponse
from app.services.orquestrador import buscar_passagens

router = APIRouter()


async def _gravar_log(
    req: BuscaRequest,
    user_id: Optional[UUID],
    total: int,
) -> None:
    """Grava busca_log em sessão própria — não depende da sessão da request."""
    async with AsyncSessionLocal() as session:
        log = BuscaLog(
            user_id=user_id,
            origem=req.origem,
            destino=req.destino,
            data_ida=req.data_ida,
            data_volta=req.data_volta,
            cabine=req.cabine.value,
            total_ofertas=total,
        )
        session.add(log)
        try:
            await session.commit()
        except Exception as exc:
            print(f"[busca_log] erro ao gravar: {exc}")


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

    # Grava o log antes de responder: em serverless uma task solta pode nunca rodar.
    # Falha no log não derruba a busca.
    if not resultado.cache_hit:
        with suppress(Exception):
            await asyncio.wait_for(_gravar_log(req, user_id, len(resultado.ofertas)), timeout=5)

    return BuscaResponse(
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
