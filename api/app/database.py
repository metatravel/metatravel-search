from collections.abc import AsyncGenerator
from typing import Optional
from uuid import uuid4

from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import NullPool

from app.config import settings

# NullPool: cada request abre/fecha sua própria conexão (serverless na Vercel).
#
# Supabase pooler em transaction mode (porta 6543): a MESMA conexão do Postgres é
# repassada a clientes diferentes. O asyncpg nomeia os prepared statements em
# sequência (__asyncpg_stmt_1__, _2_...), então duas instâncias da função colidem
# no mesmo nome e dão DuplicatePreparedStatementError — visto em produção em
# 2026-12-11 no /api/health logo após deploy. NullPool e statement_cache_size=0
# não bastam; o nome único por statement (receita da doc do SQLAlchemy para
# pgbouncer, dialeto asyncpg) resolve.
#
# timeout / command_timeout: sem eles o asyncpg espera até 60 s por um banco
# pausado ou um pooler sem resposta, travando a função inteira.
_connect_args = {
    "statement_cache_size": 0,
    "prepared_statement_cache_size": 0,
    "prepared_statement_name_func": lambda: f"__asyncpg_{uuid4()}__",
    "timeout": settings.db_connect_timeout_s,
    "command_timeout": settings.db_command_timeout_s,
}

_engine: Optional[AsyncEngine] = None
_factory: Optional[async_sessionmaker] = None


def _init() -> async_sessionmaker:
    global _engine, _factory
    if _factory is None:
        if not settings.database_url:
            raise RuntimeError("DATABASE_URL não configurada")
        _engine = create_async_engine(
            settings.database_url,
            poolclass=NullPool,
            connect_args=_connect_args,
        )
        _factory = async_sessionmaker(_engine, expire_on_commit=False)
    return _factory


def AsyncSessionLocal() -> AsyncSession:
    """Retorna um AsyncSession (context manager). Uso: async with AsyncSessionLocal() as s."""
    return _init()()


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    async with _init()() as session:
        yield session
