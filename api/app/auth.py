"""
Autenticação JWT via Supabase.
Suporta RS256/ES256 (JWKS) e HS256 (secret direto).
"""
import logging
from typing import Optional
from uuid import UUID

import jwt
from jwt import PyJWKClient
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import settings

_bearer = HTTPBearer(auto_error=False)
logger = logging.getLogger(__name__)

_jwks_client: Optional[PyJWKClient] = None

# Tokens de sessão de usuário do Supabase usam aud="authenticated".
_AUDIENCE = "authenticated"


def _get_jwks_client() -> PyJWKClient:
    global _jwks_client
    if _jwks_client is None:
        url = f"{settings.supabase_url}/auth/v1/.well-known/jwks.json"
        _jwks_client = PyJWKClient(url, cache_keys=True)
    return _jwks_client


def _decode(token: str) -> dict:
    alg = jwt.get_unverified_header(token).get("alg")

    # Chaves assimétricas (padrão em projetos Supabase recentes) via JWKS
    if alg in ("RS256", "ES256"):
        if not settings.supabase_url:
            raise ValueError("SUPABASE_URL não configurada")
        signing_key = _get_jwks_client().get_signing_key_from_jwt(token)
        return jwt.decode(
            token,
            signing_key.key,
            algorithms=[alg],
            audience=_AUDIENCE,
            leeway=10,
        )

    # Projetos legados: HS256 com o JWT secret
    if alg == "HS256":
        secret = settings.supabase_jwt_secret
        if not secret:
            raise ValueError("SUPABASE_JWT_SECRET não configurado")
        return jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            audience=_AUDIENCE,
            leeway=10,
        )

    raise jwt.InvalidAlgorithmError(f"algoritmo não aceito: {alg}")


def _payload_from_credentials(credentials: Optional[HTTPAuthorizationCredentials]) -> dict:
    if credentials is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token ausente")
    try:
        payload = _decode(credentials.credentials)
        if not payload.get("sub"):
            raise ValueError("sub ausente no token")
        UUID(payload["sub"])
        return payload
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token expirado")
    except Exception as e:
        # Detalhe fica só no log do servidor
        logger.warning("[auth] token rejeitado: %s", type(e).__name__)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token inválido")


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer),
) -> UUID:
    return UUID(_payload_from_credentials(credentials)["sub"])


async def get_current_user_optional(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer),
) -> Optional[UUID]:
    if credentials is None:
        return None
    try:
        return UUID(_decode(credentials.credentials)["sub"])
    except Exception:
        return None


def _admin_ids() -> set[str]:
    return {x.strip().lower() for x in settings.admin_user_ids.split(",") if x.strip()}


def is_admin_payload(payload: dict) -> bool:
    """
    Admin = UUID listado em ADMIN_USER_IDS, ou app_metadata.role == "admin".
    app_metadata só pode ser alterado com a service key (o usuário não edita),
    ao contrário de user_metadata, que é ignorado aqui de propósito.
    """
    sub = str(payload.get("sub", "")).lower()
    if sub and sub in _admin_ids():
        return True
    app_meta = payload.get("app_metadata") or {}
    return isinstance(app_meta, dict) and app_meta.get("role") == "admin"


def _roles_cotacao() -> set[str]:
    return {x.strip().lower() for x in settings.roles_cotacao.split(",") if x.strip()}


def pode_cotar(payload: dict) -> bool:
    """
    Usuário pode usar o buscador se app_metadata.role estiver em ROLES_COTACAO
    ou se for admin. O projeto Supabase é compartilhado com o portal, então
    estar logado não basta.
    """
    if is_admin_payload(payload):
        return True
    app_meta = payload.get("app_metadata") or {}
    role = str(app_meta.get("role", "")).lower() if isinstance(app_meta, dict) else ""
    return bool(role) and role in _roles_cotacao()


async def require_cotador(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer),
) -> UUID:
    payload = _payload_from_credentials(credentials)
    if not pode_cotar(payload):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="As cotações ainda não foram liberadas para a sua conta. Em breve elas abrem por aqui.",
        )
    return UUID(payload["sub"])


async def require_admin(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer),
) -> UUID:
    payload = _payload_from_credentials(credentials)
    if not is_admin_payload(payload):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Acesso restrito a administradores")
    return UUID(payload["sub"])
