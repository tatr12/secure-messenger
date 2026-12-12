import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi import Response

from app.routers import messages


def test_clear_conversation_is_scoped_to_the_current_user(monkeypatch):
    current_user = SimpleNamespace(id=7, username="alice")
    partner = SimpleNamespace(id=9, username="bob")

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def get_by_username(self, username):
            assert username == partner.username
            return partner

    class FakeMessageRepository:
        def __init__(self, _db):
            pass

        async def clear_conversation_for_user(self, *, user_id, partner_id):
            assert user_id == current_user.id
            assert partner_id == partner.id

    monkeypatch.setattr(messages, "UserRepository", FakeUserRepository)
    monkeypatch.setattr(messages, "MessageRepository", FakeMessageRepository)
    response = Response()

    asyncio.run(
        messages.clear_conversation_for_self(
            partner.username,
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert response.headers["cache-control"] == "no-store"


def test_delete_conversation_for_both_notifies_only_the_other_participant(monkeypatch):
    current_user = SimpleNamespace(id=7, username="alice")
    partner = SimpleNamespace(id=9, username="bob")
    publish_message = AsyncMock()

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def get_by_username(self, username):
            return partner if username == partner.username else None

    class FakeMessageRepository:
        def __init__(self, _db):
            pass

        async def delete_conversation_for_both(self, first_username, second_username):
            assert (first_username, second_username) == ("alice", "bob")

    monkeypatch.setattr(messages, "UserRepository", FakeUserRepository)
    monkeypatch.setattr(messages, "MessageRepository", FakeMessageRepository)
    monkeypatch.setattr(messages.redis_mgr, "publish_message", publish_message)
    response = Response()

    asyncio.run(
        messages.delete_conversation_for_both(
            partner.username,
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    publish_message.assert_awaited_once_with(
        "messenger_routing",
        {
            "type": "conversation_deleted",
            "partner": "alice",
            "to": "bob",
        },
    )


def test_hide_message_uses_authenticated_user_identity(monkeypatch):
    current_user = SimpleNamespace(id=7, username="alice")

    class FakeMessageRepository:
        def __init__(self, _db):
            pass

        async def hide_for_user(self, *, user_id, username, message_id):
            assert (user_id, username, message_id) == (7, "alice", 41)
            return True

    monkeypatch.setattr(messages, "MessageRepository", FakeMessageRepository)
    response = Response()

    asyncio.run(
        messages.hide_message_for_self(
            41,
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert response.headers["cache-control"] == "no-store"
