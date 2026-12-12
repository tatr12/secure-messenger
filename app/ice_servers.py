"""Authenticated, time-limited WebRTC ICE server configuration."""

import base64
import hashlib
import hmac
from time import time
from urllib.parse import urlparse

MAX_ICE_URLS = 8
MAX_ICE_URL_LENGTH = 512


def parse_ice_urls(raw_value: str, allowed_schemes: set[str]) -> list[str]:
    """Normalize the operator-managed comma-separated ICE URL list."""
    values = []
    for raw_url in str(raw_value or "").split(","):
        url = raw_url.strip()
        if not url:
            continue
        parsed = urlparse(url)
        if (
            len(url) > MAX_ICE_URL_LENGTH
            or parsed.scheme not in allowed_schemes
            or not (parsed.netloc or parsed.path)
        ):
            raise ValueError("invalid ICE server URL")
        values.append(url)

    if len(values) > MAX_ICE_URLS:
        raise ValueError("too many ICE server URLs")
    return values


def create_turn_rest_credentials(
    username: str,
    shared_secret: str,
    *,
    now: int | None = None,
    ttl_seconds: int = 3600,
) -> tuple[str, str]:
    """Create coturn REST credentials without exposing the shared secret."""
    if not shared_secret:
        raise ValueError("TURN shared secret is required")
    if not 60 <= ttl_seconds <= 86_400:
        raise ValueError("invalid TURN credential lifetime")

    expires_at = int(time() if now is None else now) + ttl_seconds
    turn_username = f"{expires_at}:{username}"
    digest = hmac.new(
        shared_secret.encode("utf-8"),
        turn_username.encode("utf-8"),
        hashlib.sha1,
    ).digest()
    return turn_username, base64.b64encode(digest).decode("ascii")


def build_ice_servers(
    *,
    username: str,
    stun_urls: str,
    turn_urls: str,
    turn_shared_secret: str,
    turn_credential_ttl_seconds: int,
    now: int | None = None,
) -> list[dict[str, object]]:
    """Return only client-safe ICE configuration for the authenticated caller."""
    servers: list[dict[str, object]] = []
    normalized_stun_urls = parse_ice_urls(stun_urls, {"stun", "stuns"})
    if normalized_stun_urls:
        servers.append({"urls": normalized_stun_urls})

    normalized_turn_urls = parse_ice_urls(turn_urls, {"turn", "turns"})
    if normalized_turn_urls and turn_shared_secret:
        turn_username, credential = create_turn_rest_credentials(
            username,
            turn_shared_secret,
            now=now,
            ttl_seconds=turn_credential_ttl_seconds,
        )
        servers.append(
            {
                "urls": normalized_turn_urls,
                "username": turn_username,
                "credential": credential,
            }
        )
    return servers
