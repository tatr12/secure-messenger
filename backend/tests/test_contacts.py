import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from fastapi import HTTPException, Response

from app.dependencies import get_current_user
from app.routers import contacts


def make_contact_entry(**overrides):
    values = {"created_at": datetime(2026, 8, 13, 13, 0, tzinfo=UTC)}
    values.update(overrides)
    return SimpleNamespace(**values)


def make_user(**overrides):
    values = {
        "id": 9,
        "username": "bob",
        "display_name": "Bob",
        "bio": "Available",
        "avatar_url": None,
        "is_active": True,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_contacts_are_listed_only_for_the_authenticated_owner(monkeypatch):
    current_user = make_user(id=7, username="alice")
    contact = make_contact_entry()
    contact_user = make_user()

    class FakeContactRepository:
        def __init__(self, _db):
            pass

        async def list_for_owner(self, owner_id):
            assert owner_id == current_user.id
            return [(contact, contact_user)]

    async def check_online(username):
        assert username == contact_user.username
        return True

    monkeypatch.setattr(contacts, "ContactRepository", FakeContactRepository)
    monkeypatch.setattr(contacts.redis_mgr, "check_online", check_online)

    response = Response()
    payload = asyncio.run(
        contacts.list_contacts(
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert payload == [
        {
            "username": "bob",
            "display_name": "Bob",
            "bio": "Available",
            "avatar_url": None,
            "is_online": True,
            "added_at": contact.created_at,
        }
    ]
    assert response.headers["Cache-Control"] == "no-store"
    route = next(route for route in contacts.router.routes if route.path == "/contacts")
    dependency_calls = {dependency.call for dependency in route.dependant.dependencies}
    assert get_current_user in dependency_calls


def test_add_contact_is_owner_scoped_and_idempotent(monkeypatch):
    current_user = make_user(id=7, username="alice")
    contact_user = make_user()
    contact = make_contact_entry()
    calls = []

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def get_by_username(self, username):
            assert username == "bob"
            return contact_user

    class FakeContactRepository:
        def __init__(self, _db):
            pass

        async def add_for_owner(self, owner_id, contact_id):
            calls.append((owner_id, contact_id))
            return contact, False

    async def check_online(_username):
        return False

    monkeypatch.setattr(contacts, "UserRepository", FakeUserRepository)
    monkeypatch.setattr(contacts, "ContactRepository", FakeContactRepository)
    monkeypatch.setattr(contacts.redis_mgr, "check_online", check_online)
    response = Response(status_code=201)

    payload = asyncio.run(
        contacts.add_contact(
            "bob",
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert calls == [(current_user.id, contact_user.id)]
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    assert payload["username"] == "bob"
    assert payload["is_online"] is False


def test_contacts_reject_current_user_and_remove_only_owned_entry(monkeypatch):
    current_user = make_user(id=7, username="alice")

    with pytest.raises(HTTPException) as error:
        asyncio.run(
            contacts.add_contact(
                "alice",
                response=Response(),
                current_user=current_user,
                db=object(),
            )
        )
    assert error.value.status_code == 400

    contact_user = make_user()

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def get_by_username(self, username):
            assert username == "bob"
            return contact_user

    class FakeContactRepository:
        def __init__(self, _db):
            pass

        async def remove_for_owner(self, owner_id, contact_id):
            assert (owner_id, contact_id) == (current_user.id, contact_user.id)
            return True

    monkeypatch.setattr(contacts, "UserRepository", FakeUserRepository)
    monkeypatch.setattr(contacts, "ContactRepository", FakeContactRepository)

    asyncio.run(
        contacts.remove_contact(
            "bob",
            response=Response(),
            current_user=current_user,
            db=object(),
        )
    )
