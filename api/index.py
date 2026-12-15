import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import re

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response

from app.api import admin, airports, busca, buscas, conexoes, cotacoes, cron, explorar, health, info, programas, trips
from app.config import settings
from app.middleware.rate_limit import RateLimitMiddleware

ALLOWED_ORIGIN_PATTERNS = [
    re.compile(r"^https://.*\.lovable\.app$"),
    re.compile(r"^http://localhost:\d+$"),
]

app = FastAPI(
    title="MetaTravel API",
    description="Busca, valora e compara passagens aéreas em milhas convertidas para R$",
    version="0.2.0",
    debug=settings.app_debug,
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^(https://.*\.lovable\.app|http://localhost:\d+)$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # A tela distingue cota esgotada (com Retry-After) do limite por minuto (sem).
    expose_headers=["Retry-After"],
)
app.add_middleware(RateLimitMiddleware)

app.include_router(health.router)
app.include_router(info.router)
app.include_router(cotacoes.router)
app.include_router(airports.router)
app.include_router(busca.router)
app.include_router(programas.router)
app.include_router(buscas.router)
app.include_router(cron.router)
app.include_router(admin.router)
app.include_router(trips.router)
app.include_router(explorar.router)
app.include_router(conexoes.router)


@app.middleware("http")
async def add_api_headers(request: Request, call_next) -> Response:
    response = await call_next(request)
    if request.url.path.startswith("/api"):
        response.headers["X-Robots-Tag"] = "noindex"
    return response


@app.get("/")
async def root() -> dict[str, str]:
    return {"app": "metatravel", "docs": "/docs", "health": "/api/health"}
