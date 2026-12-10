import logging

from fastapi import APIRouter
from sqlalchemy import text

from app.database import AsyncSessionLocal
from app.services.cache import cache_ping

logger = logging.getLogger(__name__)
router = APIRouter()


@router.get("/api/health")
async def health() -> dict[str, str]:
    db_status = "ok"

    # Verifica Postgres
    try:
        async with AsyncSessionLocal() as session:
            await session.execute(text("SELECT 1"))
    except Exception as exc:
        logger.warning("[health] db falhou: %s", exc)
        db_status = "fail"

    cache_status = await cache_ping()

    return {"status": "ok", "db": db_status, "cache": cache_status}
