import asyncio
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi import HTTPException

from app.routers import attachments

ATTACHMENT_ID = UUID("12345678-1234-4234-9234-123456789abc")


class FakeRequest:
    def __init__(self, chunks, headers=None):
        self._chunks = chunks
        self.headers = headers or {}

    async def stream(self):
        for chunk in self._chunks:
            yield chunk


def test_limited_ciphertext_rejects_streams_over_the_limit():
    request = FakeRequest([b"1234", b"5678"])

    with pytest.raises(HTTPException) as error:
        asyncio.run(attachments.read_limited_ciphertext(request, limit=7))

    assert error.value.status_code == 413


def test_limited_ciphertext_rejects_an_invalid_content_length():
    request = FakeRequest([], headers={"content-length": "invalid"})

    with pytest.raises(HTTPException) as error:
        asyncio.run(attachments.read_limited_ciphertext(request, limit=7))

    assert error.value.status_code == 400


def test_attachment_upload_stores_only_ciphertext_metadata(monkeypatch):
    saved_attachments = []

    class FakeUserRepository:
        def __init__(self, _database):
            pass

        async def get_by_username(self, username):
            assert username == "bob"
            return SimpleNamespace(is_active=True)

    class FakeAttachmentRepository:
        def __init__(self, _database):
            pass

        async def get_by_id(self, attachment_id):
            assert attachment_id == str(ATTACHMENT_ID)
            return None

        async def lock_sender(self, sender):
            assert sender == "alice"

        async def get_sender_usage(self, sender):
            assert sender == "alice"
            return 0

        async def save_idempotent(self, attachment):
            saved_attachments.append(attachment)
            return attachment, True

    monkeypatch.setattr(attachments, "UserRepository", FakeUserRepository)
    monkeypatch.setattr(
        attachments,
        "AttachmentRepository",
        FakeAttachmentRepository,
    )

    payload = asyncio.run(
        attachments.upload_attachment(
            attachment_id=ATTACHMENT_ID,
            request=FakeRequest(
                [b"encrypted", b"-bytes"],
                headers={"content-type": "application/octet-stream"},
            ),
            recipient="bob",
            current_user=SimpleNamespace(username="alice"),
            db=object(),
        )
    )

    assert payload == {
        "id": str(ATTACHMENT_ID),
        "ciphertext_size": 15,
        "created": True,
    }
    assert saved_attachments[0].sender == "alice"
    assert saved_attachments[0].receiver == "bob"
    assert saved_attachments[0].ciphertext == b"encrypted-bytes"
    assert not hasattr(saved_attachments[0], "filename")


def test_attachment_upload_enforces_the_sender_quota(monkeypatch):
    class FakeUserRepository:
        def __init__(self, _database):
            pass

        async def get_by_username(self, _username):
            return SimpleNamespace(is_active=True)

    class FakeAttachmentRepository:
        def __init__(self, _database):
            pass

        async def get_by_id(self, _attachment_id):
            return None

        async def lock_sender(self, sender):
            assert sender == "alice"

        async def get_sender_usage(self, _sender):
            return 10

    monkeypatch.setattr(attachments, "UserRepository", FakeUserRepository)
    monkeypatch.setattr(
        attachments,
        "AttachmentRepository",
        FakeAttachmentRepository,
    )
    monkeypatch.setattr(
        attachments.settings,
        "ATTACHMENT_USER_QUOTA_BYTES",
        10,
    )

    with pytest.raises(HTTPException) as error:
        asyncio.run(
            attachments.upload_attachment(
                attachment_id=ATTACHMENT_ID,
                request=FakeRequest(
                    [b"x"],
                    headers={"content-type": "application/octet-stream"},
                ),
                recipient="bob",
                current_user=SimpleNamespace(username="alice"),
                db=object(),
            )
        )

    assert error.value.status_code == 413


def test_attachment_download_is_limited_to_conversation_participants(monkeypatch):
    attachment = SimpleNamespace(
        sender="alice",
        receiver="bob",
        ciphertext=b"encrypted-bytes",
    )

    class FakeAttachmentRepository:
        def __init__(self, _database):
            pass

        async def get_by_id(self, attachment_id):
            assert attachment_id == str(ATTACHMENT_ID)
            return attachment

    monkeypatch.setattr(
        attachments,
        "AttachmentRepository",
        FakeAttachmentRepository,
    )

    response = asyncio.run(
        attachments.download_attachment(
            attachment_id=ATTACHMENT_ID,
            current_user=SimpleNamespace(username="bob"),
            db=object(),
        )
    )
    assert response.body == b"encrypted-bytes"
    assert response.headers["cache-control"] == "no-store"

    with pytest.raises(HTTPException) as error:
        asyncio.run(
            attachments.download_attachment(
                attachment_id=ATTACHMENT_ID,
                current_user=SimpleNamespace(username="mallory"),
                db=object(),
            )
        )
    assert error.value.status_code == 404


def test_only_the_sender_can_delete_an_encrypted_attachment(monkeypatch):
    attachment = SimpleNamespace(sender="alice", receiver="bob")
    deleted = []

    class FakeAttachmentRepository:
        def __init__(self, _database):
            pass

        async def get_by_id(self, _attachment_id):
            return attachment

        async def delete(self, value):
            deleted.append(value)

    monkeypatch.setattr(
        attachments,
        "AttachmentRepository",
        FakeAttachmentRepository,
    )

    response = asyncio.run(
        attachments.delete_attachment(
            attachment_id=ATTACHMENT_ID,
            current_user=SimpleNamespace(username="alice"),
            db=object(),
        )
    )
    assert response.status_code == 204
    assert deleted == [attachment]

    with pytest.raises(HTTPException) as error:
        asyncio.run(
            attachments.delete_attachment(
                attachment_id=ATTACHMENT_ID,
                current_user=SimpleNamespace(username="bob"),
                db=object(),
            )
        )
    assert error.value.status_code == 404
