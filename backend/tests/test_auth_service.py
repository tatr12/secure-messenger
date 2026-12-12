import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from aiosmtplib.errors import SMTPConnectError
from redis.exceptions import ConnectionError
from sqlalchemy.exc import SQLAlchemyError
from starlette.responses import Response
from starlette.requests import Request

from app import services
from app.routers import auth
from app.security import hash_password, verify_password


def make_request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/register",
            "headers": [],
            "client": ("127.0.0.1", 5000),
        }
    )


@pytest.fixture(autouse=True)
def allow_direct_auth_route_tests(monkeypatch):
    async def allow(*_args, **_kwargs):
        return None

    monkeypatch.setattr(auth, "enforce_auth_rate_limit", allow)


def test_hash_password():
    password = "StrongPassword123!"

    hashed = hash_password(password)

    assert hashed != password
    assert verify_password(password, hashed) is True
    assert verify_password("wrong-password", hashed) is False


def test_registration_error_does_not_expose_internal_details(monkeypatch):
    class FakeUserRepository:
        def __init__(self, _database):
            pass

        async def get_by_username(self, _username):
            return None

        async def get_by_email(self, _email):
            return None

        async def create_user(self, _data):
            raise SQLAlchemyError("database connection details")

    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)

    response = asyncio.run(
        auth.register(
            SimpleNamespace(username="alice", email="alice@example.com"),
            make_request(),
            db=object(),
        )
    )

    assert response.status_code == 500
    assert response.body == b'{"detail":"Registration failed"}'


def test_smtp_send_closes_synchronous_transport(monkeypatch):
    class SMTP:
        def __init__(self, **_kwargs):
            self.closed = False

        connect = AsyncMock()
        send_message = AsyncMock()

        def close(self):
            self.closed = True

    sender = SMTP()
    monkeypatch.setattr(services.aiosmtplib, "SMTP", lambda **_kwargs: sender)
    asyncio.run(services.send_verification_email("alice@example.com", "email-token"))
    sender.send_message.assert_awaited_once()
    assert sender.closed


@pytest.mark.parametrize("dependency", ["smtp", "redis"])
def test_failed_dispatch_is_retryable_without_replacing_keys(monkeypatch, dependency):
    data = SimpleNamespace(
        username="alice", email="alice@example.com", password="StrongPassword123!"
    )
    user = SimpleNamespace(
        id=1,
        username=data.username,
        email=data.email,
        is_verified=False,
        is_active=True,
        password_hash=hash_password(data.password),
    )
    repo = SimpleNamespace(
        get_by_username=AsyncMock(side_effect=[None, user]),
        get_by_email=AsyncMock(return_value=None),
        create_user=AsyncMock(return_value=user),
    )
    store = AsyncMock(
        side_effect=[ConnectionError(), None] if dependency == "redis" else None
    )
    send = AsyncMock(
        side_effect=(
            [SMTPConnectError("Unavailable"), None] if dependency == "smtp" else None
        )
    )
    monkeypatch.setattr(auth, "UserRepository", lambda _db: repo)
    monkeypatch.setattr(auth, "store_verification_token", store)
    monkeypatch.setattr(auth, "send_verification_email", send)

    assert (
        asyncio.run(auth.register(data, make_request(), db=object())).status_code == 503
    )
    assert (
        asyncio.run(auth.register(data, make_request(), db=object())).status_code == 200
    )
    repo.create_user.assert_awaited_once_with(data)
    assert send.await_count == (1 if dependency == "redis" else 2)


def test_verification_can_retry_after_database_failure(monkeypatch):
    user = SimpleNamespace(
        id=1, is_verified=False, is_active=True, email="alice@example.com"
    )

    async def verify_user(account):
        account.is_verified = True

    repo = SimpleNamespace(
        get_by_username=AsyncMock(return_value=user),
        verify_user=AsyncMock(side_effect=SQLAlchemyError()),
    )
    monkeypatch.setattr(auth, "UserRepository", lambda _db: repo)
    monkeypatch.setattr(
        auth,
        "verify_token",
        AsyncMock(
            return_value={
                "username": "alice",
                "email": user.email,
                "user_id": 1,
            }
        ),
    )

    def verify():
        return asyncio.run(
            auth.verify_email(make_request(), Response(), "token", db=object())
        )

    assert verify().status_code == 503
    repo.verify_user.side_effect = verify_user
    assert verify()["status"] == "success"
    assert verify()["status"] == "success"
    assert repo.verify_user.await_count == 2
