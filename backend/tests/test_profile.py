import asyncio
from types import SimpleNamespace

import pytest
from fastapi import Response
from pydantic import ValidationError

from app.routers import auth
from app.schemas import UpdateAvatarSchema, UpdateProfileSchema


def test_authenticated_profile_update_returns_persisted_values(monkeypatch):
    user = SimpleNamespace(username="alice")
    persisted = SimpleNamespace(display_name="Alice V", bio="Secure by default")

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def update_user_profile(self, username, display_name, bio):
            assert username == user.username
            assert display_name == persisted.display_name
            assert bio == persisted.bio
            return persisted

    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)

    payload = asyncio.run(
        auth.update_profile(
            UpdateProfileSchema(
                display_name=persisted.display_name,
                bio=persisted.bio,
            ),
            current_user=user,
            db=object(),
        )
    )

    assert payload == {
        "status": "success",
        "display_name": persisted.display_name,
        "bio": persisted.bio,
    }


def test_profile_update_rejects_a_blank_display_name():
    with pytest.raises(ValidationError):
        UpdateProfileSchema(display_name="   ", bio="Secure by default")


def test_avatar_schema_only_accepts_small_raster_data_urls():
    valid_png = "data:image/png;base64,iVBORw0KGgoAAAAAAAAAAA=="

    avatar = UpdateAvatarSchema(avatar_data_url=valid_png)

    assert avatar.avatar_data_url == valid_png
    with pytest.raises(ValidationError):
        UpdateAvatarSchema(avatar_data_url="data:image/svg+xml;base64,PHN2Zz4=")


def test_authenticated_avatar_update_returns_only_the_saved_data_url(monkeypatch):
    user = SimpleNamespace(username="alice")
    avatar_url = "data:image/png;base64,iVBORw0KGgoAAAAAAAAAAA=="
    persisted = SimpleNamespace(avatar_url=avatar_url)

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def update_user_avatar(self, username, value):
            assert username == user.username
            assert value == avatar_url
            return persisted

    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)
    response = Response()
    payload = asyncio.run(
        auth.update_avatar(
            UpdateAvatarSchema(avatar_data_url=avatar_url),
            response=response,
            current_user=user,
            db=object(),
        )
    )

    assert payload == {"avatar_url": avatar_url}
    assert response.headers["cache-control"] == "no-store"


def test_user_search_returns_public_avatar_data(monkeypatch):
    avatar_url = "data:image/png;base64,iVBORw0KGgoAAAAAAAAAAA=="
    user = SimpleNamespace(
        username="bob",
        display_name="Bob",
        bio="Available",
        avatar_url=avatar_url,
    )

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def search_users(self, query, exclude):
            assert (query, exclude) == ("bo", "alice")
            return [user]

    async def check_online(username):
        assert username == user.username
        return True

    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)
    monkeypatch.setattr(auth.redis_mgr, "check_online", check_online)

    payload = asyncio.run(auth.search_users(q="bo", exclude="alice", db=object()))

    assert payload == [
        {
            "username": "bob",
            "display_name": "Bob",
            "bio": "Available",
            "avatar_url": avatar_url,
            "is_online": True,
        }
    ]
