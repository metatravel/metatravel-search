from datetime import date, datetime
from decimal import Decimal
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_session
from app.models.milhas import RETENCAO_RESULTADOS_DIAS, BuscaLog, BuscaResultado
from app.schemas.busca import BuscaResponse
from app.services.azul_pelo_mundo import marcar_internacional

router = APIRouter()


class BuscaLogOut(BaseModel):
    id: int
    origem: str
    destino: str
    data_ida: date
    data_volta: Optional[date] = None
    cabine: str
    total_ofertas: int
    criado_em: datetime
    # Há resultado guardado (até RETENCAO_RESULTADOS_DIAS) para reabrir sem gastar cota.
    tem_resultado: bool = False


class BuscasResponse(BaseModel):
    total: int
    pagina: int
    por_pagina: int
    items: list[BuscaLogOut]


@router.get("/api/buscas/minhas", response_model=BuscasResponse)
async def minhas_buscas(
    pagina: int = Query(default=1, ge=1),
    por_pagina: int = Query(default=20, ge=1, le=100),
    user_id: UUID = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> BuscasResponse:
    offset = (pagina - 1) * por_pagina

    total_stmt = select(func.count()).where(BuscaLog.user_id == user_id).select_from(BuscaLog)
    total = (await session.execute(total_stmt)).scalar_one()

    stmt = (
        select(BuscaLog, BuscaResultado.busca_id.is_not(None).label("tem_resultado"))
        .outerjoin(BuscaResultado, BuscaResultado.busca_id == BuscaLog.id)
        .where(BuscaLog.user_id == user_id)
        .order_by(BuscaLog.criado_em.desc())
        .offset(offset)
        .limit(por_pagina)
    )
    linhas = (await session.execute(stmt)).all()

    return BuscasResponse(
        total=total,
        pagina=pagina,
        por_pagina=por_pagina,
        items=[
            BuscaLogOut(
                id=b.id,
                origem=b.origem,
                destino=b.destino,
                data_ida=b.data_ida,
                data_volta=b.data_volta,
                cabine=b.cabine,
                total_ofertas=b.total_ofertas,
                criado_em=b.criado_em,
                tem_resultado=bool(tem),
            )
            for b, tem in linhas
        ],
    )


class ResultadoSalvoOut(BaseModel):
    busca_id: int
    salvo_em: datetime
    resposta: BuscaResponse


@router.get("/api/buscas/{busca_id}/resultado", response_model=ResultadoSalvoOut)
async def resultado_salvo(
    busca_id: int,
    user_id: UUID = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ResultadoSalvoOut:
    """Resultado guardado de uma busca do próprio usuário (sem consultar a fonte)."""
    stmt = select(BuscaResultado).where(
        BuscaResultado.busca_id == busca_id,
        BuscaResultado.user_id == user_id,  # só o dono; de outro usuário responde 404, como inexistente
    )
    salvo = (await session.execute(stmt)).scalars().first()
    if salvo is None:
        raise HTTPException(
            status_code=404,
            detail=f"Resultado não encontrado. Ele fica guardado por {RETENCAO_RESULTADOS_DIAS} dias; refaça a busca.",
        )
    resposta = BuscaResponse.model_validate(salvo.resposta)
    # Resultado guardado antes do campo `internacional` (dez/2026) também mostra o
    # link do Azul Pelo Mundo no detalhe.
    marcar_internacional(resposta.ofertas)
    return ResultadoSalvoOut(busca_id=salvo.busca_id, salvo_em=salvo.criado_em, resposta=resposta)
