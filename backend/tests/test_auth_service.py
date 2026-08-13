import asyncio
from types import SimpleNamespace

from app.routers import auth
from app.security import hash_password, verify_password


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
            db=object(),
        )
    )

    assert response.status_code == 500
    assert response.body == b'{"detail":"Registration failed"}'
