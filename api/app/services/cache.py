"""
Cache via Upstash Redis REST API (cliente assíncrono).

Stateless e compatível com serverless (sem conexão persistente).
Em caso de falha do Redis, degrada silenciosamente: a busca continua sem cache.
"""
import json
import logging
from typing import Any, Optional

from upstash_redis.asyncio import Redis

from app.config import settings

logger = logging.getLogger(__name__)

_client: Optional[Redis] = None


def _get_client() -> Optional[Redis]:
    """Cliente assíncrono do Upstash, ou None quando as credenciais não existem."""
    global _client
    if _client is not None:
        return _client
    if not settings.upstash_redis_rest_url or not settings.upstash_redis_rest_token:
        return None
    try:
        _client = Redis(
            url=settings.upstash_redis_rest_url,
            token=settings.upstash_redis_rest_token,
        )
    except Exception as exc:
        logger.warning("[cache] falha ao criar cliente Redis: %s", exc)
    return _client


async def cache_get(key: str) -> Optional[Any]:
    client = _get_client()
    if client is None:
        return None
    try:
        raw = await client.get(key)
        if raw is None:
            return None
        return json.loads(raw)
    except Exception as exc:
        logger.warning("[cache] erro no get (%s): %s", key, exc)
        return None


async def cache_set(key: str, value: Any, ttl: int = 900) -> bool:
    """True quando gravou; False sem Redis ou com erro (a busca segue sem cache)."""
    client = _get_client()
    if client is None:
        return False
    try:
        await client.set(key, json.dumps(value), ex=ttl)
        return True
    except Exception as exc:
        logger.warning("[cache] erro no set (%s): %s", key, exc)
        return False


async def cache_delete(key: str) -> bool:
    """Apaga a chave; False sem Redis ou com erro (quem lê cai no TTL normal)."""
    client = _get_client()
    if client is None:
        return False
    try:
        await client.delete(key)
        return True
    except Exception as exc:
        logger.warning("[cache] erro no delete (%s): %s", key, exc)
        return False


async def cache_incr(key: str, ttl: int) -> Optional[int]:
    """Incrementa um contador com expiração; None quando o Redis não está disponível."""
    client = _get_client()
    if client is None:
        return None
    try:
        contagem = await client.incr(key)
        if contagem == 1:
            await client.expire(key, ttl)
        return int(contagem)
    except Exception as exc:
        logger.warning("[cache] erro no incr (%s): %s", key, exc)
        return None


async def cache_ping() -> str:
    """'ok', 'unavailable' (sem credenciais) ou 'fail'."""
    client = _get_client()
    if client is None:
        return "unavailable"
    try:
        await client.set("health:ping", "1", ex=10)
        return "ok"
    except Exception as exc:
        logger.warning("[cache] ping falhou: %s", exc)
        return "fail"
