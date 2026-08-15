import hashlib
import ipaddress
import logging

from fastapi import HTTPException, Request

from app.database import redis_mgr

logger = logging.getLogger(__name__)


def _client_ip(request: Request) -> str:
    """Use the Nginx-provided address when it is a valid IP literal."""
    real_ip = request.headers.get("x-real-ip", "").strip()
    try:
        return ipaddress.ip_address(real_ip).compressed
    except ValueError:
        pass

    direct_ip = request.client.host if request.client else "unknown"
    try:
        return ipaddress.ip_address(direct_ip).compressed
    except ValueError:
        return "unknown"


def auth_rate_limit_key(request: Request, scope: str) -> str:
    identity = _client_ip(request).encode("utf-8")
    digest = hashlib.sha256(identity).hexdigest()
    return f"rate-limit:auth:{scope}:{digest}"


async def enforce_auth_rate_limit(
    request: Request,
    scope: str,
    *,
    limit: int,
    window_seconds: int,
) -> None:
    """Reject excess authentication requests without retaining raw client IPs."""
    try:
        allowed, retry_after = await redis_mgr.consume_rate_limit(
            auth_rate_limit_key(request, scope),
            limit=limit,
            window_seconds=window_seconds,
        )
    except Exception as error:
        logger.exception("Auth rate limiting is unavailable")
        raise HTTPException(
            status_code=503,
            detail="Authentication service is temporarily unavailable",
            headers={"Cache-Control": "no-store"},
        ) from error

    if allowed:
        return

    raise HTTPException(
        status_code=429,
        detail="Too many authentication attempts. Try again later.",
        headers={
            "Cache-Control": "no-store",
            "Retry-After": str(retry_after),
        },
    )
