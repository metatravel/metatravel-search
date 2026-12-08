"""
Endpoint de voos detalhados de uma rota/data/programa.
A fonte (seats.aero hoje) fica atrás de app.adapters; este módulo não
conhece fornecedor.
"""
from fastapi import APIRouter, HTTPException, Query

from app.adapters.base import FonteErroHTTP, FonteTimeout
from app.adapters.registry import fonte_detalhe
from app.schemas.trip import BookingLink, Segmento, Trip  # noqa: F401 (reexport)

router = APIRouter()


@router.get("/api/trips", response_model=list[Trip])
async def get_trips(
    origem: str = Query(..., pattern=r"^[A-Za-z]{3}$"),
    destino: str = Query(..., pattern=r"^[A-Za-z]{3}$"),
    data: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$", description="YYYY-MM-DD"),
    cabine: str = Query(default="economica"),
    programa: str = Query(default="", pattern=r"^[a-z_]{0,32}$"),
) -> list[Trip]:
    """Retorna voos disponíveis da fonte de dados ativa."""
    fonte = fonte_detalhe()
    if fonte is None:
        return []
    try:
        return await fonte.detalhar_voos(origem, destino, data, cabine, programa)
    except FonteTimeout:
        raise HTTPException(status_code=504, detail="Timeout ao consultar disponibilidade")
    except FonteErroHTTP as exc:
        raise HTTPException(status_code=exc.status_code, detail="Erro na fonte de disponibilidade")
    except Exception as exc:
        print(f"[trips] erro inesperado: {type(exc).__name__}: {exc}")
        raise HTTPException(status_code=502, detail="Erro ao consultar disponibilidade")
