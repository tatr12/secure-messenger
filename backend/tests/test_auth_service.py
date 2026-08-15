import asyncio
from types import SimpleNamespace

import pytest
from starlette.requests import Request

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
            raise RuntimeError("database connection details")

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
