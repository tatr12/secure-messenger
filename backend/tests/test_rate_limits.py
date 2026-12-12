import asyncio

import pytest
from fastapi import HTTPException
from fastapi import Response
from starlette.requests import Request

from app.database import RedisManager
from app.rate_limits import auth_rate_limit_key, enforce_auth_rate_limit
from app.routers import auth
import app.rate_limits as rate_limits


def make_request(*, real_ip: str | None = None) -> Request:
    headers = []
    if real_ip:
        headers.append((b"x-real-ip", real_ip.encode("ascii")))
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/login",
            "headers": headers,
            "client": ("172.20.0.4", 5000),
        }
    )


def test_rate_limit_key_uses_valid_forwarded_ip_without_storing_it(monkeypatch):
    request = make_request(real_ip="203.0.113.9")

    key = auth_rate_limit_key(request, "login")

    assert key.startswith("rate-limit:auth:login:")
    assert "203.0.113.9" not in key
    assert len(key.rsplit(":", maxsplit=1)[-1]) == 64


def test_rate_limit_rejects_excess_attempts_with_retry_after(monkeypatch):
    calls = []

    async def consume(_key, *, limit, window_seconds):
        calls.append((limit, window_seconds))
        return False, 42

    monkeypatch.setattr(rate_limits.redis_mgr, "consume_rate_limit", consume)

    with pytest.raises(HTTPException) as error:
        asyncio.run(
            enforce_auth_rate_limit(
                make_request(),
                "login",
                limit=8,
                window_seconds=900,
            )
        )

    assert calls == [(8, 900)]
    assert error.value.status_code == 429
    assert error.value.headers == {
        "Cache-Control": "no-store",
        "Retry-After": "42",
    }


def test_rate_limit_fails_closed_when_redis_is_unavailable(monkeypatch):
    async def unavailable(*_args, **_kwargs):
        raise ConnectionError("Redis unavailable")

    monkeypatch.setattr(rate_limits.redis_mgr, "consume_rate_limit", unavailable)

    with pytest.raises(HTTPException) as error:
        asyncio.run(
            enforce_auth_rate_limit(
                make_request(),
                "register",
                limit=5,
                window_seconds=3600,
            )
        )

    assert error.value.status_code == 503
    assert error.value.headers == {"Cache-Control": "no-store"}


def test_redis_rate_limit_consumption_is_atomic_and_reports_ttl():
    calls = []

    class FakeRedis:
        async def eval(self, script, number_of_keys, key, window_seconds):
            calls.append((script, number_of_keys, key, window_seconds))
            return [3, 57]

    manager = RedisManager()
    manager.client = FakeRedis()

    allowed, retry_after = asyncio.run(
        manager.consume_rate_limit(
            "rate-limit:auth:login:hash",
            limit=2,
            window_seconds=60,
        )
    )

    assert allowed is False
    assert retry_after == 57
    assert calls[0][1:] == (1, "rate-limit:auth:login:hash", 60)
    assert "INCR" in calls[0][0]


def test_login_uses_the_configured_rate_limit(monkeypatch):
    calls = []

    async def enforce(request, scope, *, limit, window_seconds):
        calls.append((request, scope, limit, window_seconds))

    monkeypatch.setattr(auth, "enforce_auth_rate_limit", enforce)

    response = asyncio.run(auth.login({}, make_request(), Response(), db=object()))

    assert response.status_code == 400
    assert len(calls) == 1
    _, scope, limit, window_seconds = calls[0]
    assert (scope, limit, window_seconds) == (
        "login",
        auth.settings.AUTH_LOGIN_RATE_LIMIT,
        auth.settings.AUTH_LOGIN_RATE_WINDOW_SECONDS,
    )
