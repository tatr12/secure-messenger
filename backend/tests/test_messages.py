import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from app.models import MessageTable
from app.message_protocol import serialize_message
from app.repositories import MessageRepository
from app.routers import auth
from app.routers.websocket import MessageProtocolError, resolve_message_key_metadata


def test_delivery_receipt_advances_the_matching_message():
    database = SimpleNamespace(get=AsyncMock(), commit=AsyncMock())
    message = SimpleNamespace(receiver="bob", status="sent")
    database.get.return_value = message

    result = asyncio.run(
        MessageRepository(database).mark_as_delivered(
            message_id=42,
            receiver="bob",
        )
    )

    database.get.assert_awaited_once_with(MessageTable, 42)
    database.commit.assert_awaited_once()
    assert result is message
    assert message.status == "delivered"
    assert message.delivered_at is not None


def test_delivery_receipt_cannot_update_another_receiver_message():
    database = SimpleNamespace(get=AsyncMock(), commit=AsyncMock())
    message = SimpleNamespace(receiver="charlie", status="sent")
    database.get.return_value = message

    result = asyncio.run(
        MessageRepository(database).mark_as_delivered(
            message_id=42,
            receiver="bob",
        )
    )

    database.commit.assert_not_awaited()
    assert result is None
    assert message.status == "sent"


def test_idempotent_save_returns_an_existing_client_message():
    database = SimpleNamespace()
    repository = MessageRepository(database)
    existing = SimpleNamespace(id=7)
    repository.get_by_client_message_id = AsyncMock(return_value=existing)
    candidate = MessageTable(
        sender="alice",
        receiver="bob",
        client_message_id="client-7",
        ciphertext="ciphertext",
        iv="iv",
        time_str="12:00",
    )

    message, created = asyncio.run(repository.save_message_idempotent(candidate))

    assert message is existing
    assert created is False


def test_idempotent_save_persists_a_new_client_message():
    database = SimpleNamespace(
        add=Mock(),
        commit=AsyncMock(),
        refresh=AsyncMock(),
    )
    repository = MessageRepository(database)
    repository.get_by_client_message_id = AsyncMock(return_value=None)
    candidate = MessageTable(
        sender="alice",
        receiver="bob",
        client_message_id="client-8",
        ciphertext="ciphertext",
        iv="iv",
        time_str="12:00",
    )

    message, created = asyncio.run(repository.save_message_idempotent(candidate))

    database.add.assert_called_once_with(candidate)
    database.commit.assert_awaited_once()
    database.refresh.assert_awaited_once_with(candidate)
    assert message is candidate
    assert created is True


def make_message(message_id: int):
    created_at = datetime(2026, 7, 31, 12, message_id, tzinfo=UTC)
    return SimpleNamespace(
        id=message_id,
        client_message_id=f"client-{message_id}",
        sender="alice",
        receiver="bob",
        ciphertext="ciphertext",
        iv="iv",
        time_str="12:00",
        status="sent",
        created_at=created_at,
        delivered_at=None,
        read_at=None,
    )


def test_message_serialization_exposes_server_timestamps():
    payload = serialize_message(make_message(3))

    assert payload["id"] == 3
    assert payload["client_id"] == "client-3"
    assert payload["created_at"] == "2026-07-31T12:03:00+00:00"
    assert payload["version"] == 1
    assert "sender_key_id" not in payload
    assert "recipient_key_id" not in payload


def test_v2_message_serialization_exposes_exact_key_references():
    message = make_message(4)
    message.protocol_version = 2
    message.sender_key_id = "b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4"
    message.recipient_key_id = "7ccae564-2846-4f5b-b5c3-8fbe7a0f7b5d"

    payload = serialize_message(message)

    assert payload["version"] == 2
    assert payload["sender_key_id"] == message.sender_key_id
    assert payload["recipient_key_id"] == message.recipient_key_id


def test_v1_message_metadata_does_not_query_the_key_registry():
    repository = SimpleNamespace(
        get_active_e2ee_key=AsyncMock(),
        get_by_username=AsyncMock(),
    )

    result = asyncio.run(
        resolve_message_key_metadata(
            {"to": "bob", "ciphertext": "ciphertext", "iv": "iv"},
            SimpleNamespace(),
            repository,
        )
    )

    assert result == (1, None, None)
    repository.get_active_e2ee_key.assert_not_awaited()
    repository.get_by_username.assert_not_awaited()


def test_v2_message_metadata_requires_both_current_active_keys():
    sender = SimpleNamespace(id=1, username="alice")
    recipient = SimpleNamespace(id=2, username="bob", is_active=True)
    sender_key = SimpleNamespace(id="b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4")
    recipient_key = SimpleNamespace(id="7ccae564-2846-4f5b-b5c3-8fbe7a0f7b5d")
    repository = SimpleNamespace(
        get_active_e2ee_key=AsyncMock(side_effect=[sender_key, recipient_key]),
        get_by_username=AsyncMock(return_value=recipient),
    )
    packet = {
        "version": 2,
        "to": "bob",
        "sender_key_id": sender_key.id,
        "recipient_key_id": recipient_key.id,
    }

    result = asyncio.run(resolve_message_key_metadata(packet, sender, repository))

    assert result == (2, sender_key.id, recipient_key.id)
    repository.get_by_username.assert_awaited_once_with("bob")
    assert repository.get_active_e2ee_key.await_args_list[0].args == (sender,)
    assert repository.get_active_e2ee_key.await_args_list[1].args == (recipient,)


def test_v2_message_metadata_rejects_a_key_that_is_not_the_recipient_active_key():
    sender = SimpleNamespace(id=1, username="alice")
    recipient = SimpleNamespace(id=2, username="bob", is_active=True)
    sender_key = SimpleNamespace(id="b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4")
    recipient_key = SimpleNamespace(id="7ccae564-2846-4f5b-b5c3-8fbe7a0f7b5d")
    repository = SimpleNamespace(
        get_active_e2ee_key=AsyncMock(side_effect=[sender_key, recipient_key]),
        get_by_username=AsyncMock(return_value=recipient),
    )

    with pytest.raises(MessageProtocolError) as error:
        asyncio.run(
            resolve_message_key_metadata(
                {
                    "version": 2,
                    "to": "bob",
                    "sender_key_id": sender_key.id,
                    "recipient_key_id": "ab5de7e6-16cf-4f9c-a72c-c96080891973",
                },
                sender,
                repository,
            )
        )

    assert error.value.code == "recipient-key-is-not-active"


def test_unread_history_query_filters_incoming_non_read_rows():
    result = SimpleNamespace(
        scalars=lambda: SimpleNamespace(all=lambda: []),
    )
    database = SimpleNamespace(execute=AsyncMock(return_value=result))

    asyncio.run(
        MessageRepository(database).get_history_page(
            "alice",
            7,
            before_id=None,
            limit=50,
            unread_only=True,
        )
    )

    statement = database.execute.await_args.args[0]
    sql = str(statement.compile(compile_kwargs={"literal_binds": True}))
    assert "messages.receiver = 'alice'" in sql
    assert "messages.status != 'read'" in sql


def test_paginated_history_returns_cursor_and_chat_metadata(monkeypatch):
    class FakeMessageRepository:
        def __init__(self, _database):
            pass

        async def get_history_page(
            self,
            username,
            user_id,
            *,
            before_id,
            limit,
            unread_only,
        ):
            assert username == "alice"
            assert user_id == 7
            assert before_id is None
            assert limit == 3
            assert unread_only is False
            return [make_message(1), make_message(2), make_message(3)]

        async def get_unread_counts(self, username, user_id):
            assert username == "alice"
            assert user_id == 7
            return {"bob": 4}

        async def get_chat_partners(self, username, user_id):
            assert username == "alice"
            assert user_id == 7
            return ["bob"]

    monkeypatch.setattr(auth, "MessageRepository", FakeMessageRepository)

    payload = asyncio.run(
        auth.get_history_page(
            before_id=None,
            limit=2,
            unread_only=False,
            current_user=SimpleNamespace(id=7, username="alice"),
            db=object(),
        )
    )

    assert [message["id"] for message in payload["messages"]] == [2, 3]
    assert payload["next_before_id"] == 2
    assert payload["unread_counts"] == {"bob": 4}
    assert payload["chat_partners"] == ["bob"]


def test_paginated_history_can_filter_unread_rows(monkeypatch):
    repository = SimpleNamespace(
        get_history_page=AsyncMock(return_value=[make_message(1)]),
        get_unread_counts=AsyncMock(return_value={"bob": 1}),
        get_chat_partners=AsyncMock(return_value=["bob"]),
    )
    monkeypatch.setattr(auth, "MessageRepository", lambda _database: repository)

    asyncio.run(
        auth.get_history_page(
            before_id=10,
            limit=50,
            unread_only=True,
            current_user=SimpleNamespace(id=7, username="alice"),
            db=object(),
        )
    )

    repository.get_history_page.assert_awaited_once_with(
        "alice",
        7,
        before_id=10,
        limit=51,
        unread_only=True,
    )
