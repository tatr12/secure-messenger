from types import SimpleNamespace
from uuid import UUID

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.database import get_db
from app.jwt import create_access_token
from app.routers import attachments

ATTACHMENT_ID = UUID("12345678-1234-4234-9234-123456789abc")


def make_attachment_client(monkeypatch):
    users = {
        "alice": SimpleNamespace(id=1, username="alice", is_active=True),
        "bob": SimpleNamespace(id=2, username="bob", is_active=True),
        "mallory": SimpleNamespace(id=3, username="mallory", is_active=True),
    }
    stored_attachments = {}

    class FakeUserRepository:
        def __init__(self, _database):
            pass

        async def get_by_username(self, username):
            return users.get(username)

    class FakeSessionRepository:
        def __init__(self, _database):
            pass

        async def get_active_by_id(self, session_id, *, user_id):
            if session_id != f"session-{user_id}":
                return None
            return SimpleNamespace(id=session_id, user_id=user_id)

    class FakeAttachmentRepository:
        def __init__(self, _database):
            pass

        async def lock_sender(self, sender):
            assert sender in users

        async def get_by_id(self, attachment_id):
            return stored_attachments.get(attachment_id)

        async def get_sender_usage(self, sender):
            return sum(
                item.ciphertext_size
                for item in stored_attachments.values()
                if item.sender == sender
            )

        async def save_idempotent(self, attachment):
            existing = stored_attachments.get(attachment.id)
            if existing is not None:
                return existing, False
            stored_attachments[attachment.id] = attachment
            return attachment, True

        async def delete(self, attachment):
            stored_attachments.pop(attachment.id, None)

    async def override_get_db():
        yield object()

    monkeypatch.setattr("app.dependencies.UserRepository", FakeUserRepository)
    monkeypatch.setattr("app.dependencies.SessionRepository", FakeSessionRepository)
    monkeypatch.setattr(attachments, "UserRepository", FakeUserRepository)
    monkeypatch.setattr(attachments, "AttachmentRepository", FakeAttachmentRepository)

    app = FastAPI()
    app.include_router(attachments.router)
    app.dependency_overrides[get_db] = override_get_db

    return TestClient(app), users, stored_attachments


def auth_headers(user):
    token = create_access_token(
        {
            "sub": user.username,
            "user_id": user.id,
            "sid": f"session-{user.id}",
        }
    )
    return {"Authorization": f"Bearer {token}"}


def test_attachment_http_requires_an_authenticated_session(monkeypatch):
    client, _users, _stored_attachments = make_attachment_client(monkeypatch)

    response = client.post(
        f"/attachments/{ATTACHMENT_ID}?recipient=bob",
        content=b"ciphertext",
        headers={"Content-Type": "application/octet-stream"},
    )

    assert response.status_code == 401


def test_attachment_http_allows_only_conversation_participants(monkeypatch):
    client, users, stored_attachments = make_attachment_client(monkeypatch)
    upload_response = client.post(
        f"/attachments/{ATTACHMENT_ID}?recipient=bob",
        content=b"ciphertext",
        headers={
            **auth_headers(users["alice"]),
            "Content-Type": "application/octet-stream",
        },
    )

    assert upload_response.status_code == 201
    assert upload_response.json() == {
        "id": str(ATTACHMENT_ID),
        "ciphertext_size": len(b"ciphertext"),
        "created": True,
    }
    assert stored_attachments[str(ATTACHMENT_ID)].ciphertext == b"ciphertext"

    receiver_response = client.get(
        f"/attachments/{ATTACHMENT_ID}",
        headers=auth_headers(users["bob"]),
    )
    assert receiver_response.status_code == 200
    assert receiver_response.content == b"ciphertext"
    assert receiver_response.headers["cache-control"] == "no-store"
    assert receiver_response.headers["content-type"] == "application/octet-stream"

    outsider_response = client.get(
        f"/attachments/{ATTACHMENT_ID}",
        headers=auth_headers(users["mallory"]),
    )
    assert outsider_response.status_code == 404

    delete_response = client.delete(
        f"/attachments/{ATTACHMENT_ID}",
        headers=auth_headers(users["alice"]),
    )
    assert delete_response.status_code == 204
    assert str(ATTACHMENT_ID) not in stored_attachments
