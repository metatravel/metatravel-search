"""
Explorar destinos (POST /api/explorar) e regiões curadas (GET /api/regioes).
A fonte de dados fica atrás de app.adapters; este módulo não conhece fornecedor.
"""
import asyncio
from contextlib import suppress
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
    explorar_destinos,
    segundos_ate_reset_cota,
)

router = APIRouter()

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
        try:
            await session.commit()
        except Exception as exc:
            print(f"[explorar_log] erro ao gravar: {exc}")


@router.post("/api/explorar", response_model=ExplorarResponse)
async def explorar(
    req: ExplorarRequest,
    session: AsyncSession = Depends(get_session),
    user_id: UUID = Depends(require_cotador),
) -> ExplorarResponse:
    try:
        resultado = await explorar_destinos(req, session)
    except CotaInsuficiente:
        raise HTTPException(
            status_code=429,
            detail=MSG_COTA_BAIXA,
            headers={"Retry-After": str(segundos_ate_reset_cota())},
        )
    if not resultado.cache_hit and not resultado.fontes_consultadas:
        raise HTTPException(
            status_code=503,
            detail="Nenhuma fonte de disponibilidade configurada. Avise o administrador.",
        )

    # Grava o log antes de responder: em serverless uma task solta pode nunca rodar.
    # Falha no log não derruba a exploração.
    if not resultado.cache_hit:
        with suppress(Exception):
            await asyncio.wait_for(_gravar_log(req, user_id, resultado.total_ofertas), timeout=5)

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
