"""
Rate limit por IP via Upstash Redis, com limite próprio por balde.
- POST /api/busca:    anônimo 10 req/min, autenticado 30 req/min
- GET  /api/trips:    anônimo 10 req/min, autenticado 30 req/min
  (cada chamada a /api/trips gera até 9 requisições ao seats.aero)
- POST /api/explorar: 6 req/min (cada exploração faz até 8 consultas paginadas
  à fonte e gasta a cota diária; anônimo recebe 401 de qualquer forma)

Sem Redis configurado ou com Redis fora do ar, o limite é ignorado:
indisponibilidade do cache nunca derruba a busca.
"""
import time

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.auth import _decode
from app.services.cache import cache_incr

_LIMIT_ANONIMO = 10
_LIMIT_AUTENTICADO = 30


# (método, caminho) -> nome do balde
_ROTAS_LIMITADAS = {
    ("POST", "/api/busca"): "busca",
    ("GET", "/api/trips"): "trips",
    ("POST", "/api/explorar"): "explorar",
}

# balde -> (limite anônimo, limite autenticado), por minuto
_LIMITES: dict[str, tuple[int, int]] = {
    "busca": (_LIMIT_ANONIMO, _LIMIT_AUTENTICADO),
    "trips": (_LIMIT_ANONIMO, _LIMIT_AUTENTICADO),
    "explorar": (6, 6),
}


def _limite(balde: str, autenticado: bool) -> int:
    anonimo, logado = _LIMITES.get(balde, (_LIMIT_ANONIMO, _LIMIT_AUTENTICADO))
    return logado if autenticado else anonimo


def _get_ip(request: Request) -> str:
    # Na Vercel, x-vercel-forwarded-for é definido pela borda e não vem do cliente
    vercel_ip = request.headers.get("x-vercel-forwarded-for")
    if vercel_ip:
        return vercel_ip.split(",")[0].strip()
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _is_authenticated(request: Request) -> bool:
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return False
    try:
        _decode(auth[7:])  # aceita HS256 e ES256/RS256 (JWKS), como o resto da API
        return True
    except Exception:
        return False


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        balde = _ROTAS_LIMITADAS.get((request.method, request.url.path))
        if balde is None:
            return await call_next(request)

        ip = _get_ip(request)
        autenticado = _is_authenticated(request)
        limite = _limite(balde, autenticado)
        minuto = int(time.time() // 60)
        key = f"ratelimit:{balde}:{ip}:{minuto}"

        contagem = await cache_incr(key, ttl=60)
        if contagem is None:
            # Redis indisponível — deixa passar (não bloqueia o serviço)
            return await call_next(request)

        if contagem > limite:
            return JSONResponse(
                status_code=429,
                content={"detail": "Muitas buscas. Aguarde 1 minuto e tente novamente."},
                headers={"Retry-After": "60"},
            )

        response = await call_next(request)
        response.headers["X-RateLimit-Limit"] = str(limite)
        response.headers["X-RateLimit-Remaining"] = str(max(0, limite - contagem))
        return response
