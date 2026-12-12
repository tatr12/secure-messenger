import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from fastapi import HTTPException, Response
from pydantic import ValidationError

from app.dependencies import get_current_user
from app.routers import channels
from app.schemas import (
    CreateChannelPostSchema,
    CreateChannelSchema,
    UpdateChannelPostReactionSchema,
)


def make_user(**overrides):
    values = {
        "id": 7,
        "username": "alice",
        "display_name": "Alice",
        "avatar_url": None,
        "is_active": True,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def make_channel(**overrides):
    values = {
        "id": "f2a5d680-6d65-470c-b99c-3a7e0e0d63c8",
        "owner_id": 7,
        "slug": "voiden_news",
        "title": "VØIDEN News",
        "description": "Product updates",
        "visibility": "public",
        "created_at": datetime(2026, 8, 15, 9, 0, tzinfo=UTC),
        "updated_at": datetime(2026, 8, 15, 9, 0, tzinfo=UTC),
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def make_membership(**overrides):
    values = {
        "channel_id": "f2a5d680-6d65-470c-b99c-3a7e0e0d63c8",
        "user_id": 7,
        "role": "owner",
        "joined_at": datetime(2026, 8, 15, 9, 0, tzinfo=UTC),
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_create_channel_assigns_the_creator_owner_role(monkeypatch):
    current_user = make_user()
    channel = make_channel()
    membership = make_membership()

    class FakeChannelRepository:
        def __init__(self, _db):
            pass

        async def create(self, data, owner_id):
            assert data.slug == channel.slug
            assert owner_id == current_user.id
            return channel, membership

        async def get_owner(self, persisted_channel):
            assert persisted_channel is channel
            return current_user

        async def count_members(self, channel_id):
            assert channel_id == channel.id
            return 1

    monkeypatch.setattr(channels, "ChannelRepository", FakeChannelRepository)
    response = Response(status_code=201)

    payload = asyncio.run(
        channels.create_channel(
            CreateChannelSchema(
                slug="voiden_news",
                title="VØIDEN News",
                description="Product updates",
            ),
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert payload["role"] == "owner"
    assert payload["is_subscribed"] is True
    assert payload["subscriber_count"] == 1
    assert response.headers["Cache-Control"] == "no-store"


def test_private_channel_is_not_discoverable_to_a_non_member(monkeypatch):
    current_user = make_user(id=8, username="bob")
    private_channel = make_channel(visibility="private")

    class FakeChannelRepository:
        def __init__(self, _db):
            pass

        async def get_by_slug(self, slug):
            assert slug == private_channel.slug
            return private_channel

        async def get_membership(self, channel_id, user_id):
            assert (channel_id, user_id) == (private_channel.id, current_user.id)
            return None

    monkeypatch.setattr(channels, "ChannelRepository", FakeChannelRepository)

    with pytest.raises(HTTPException) as error:
        asyncio.run(
            channels.get_channel(
                private_channel.slug,
                response=Response(),
                current_user=current_user,
                db=object(),
            )
        )

    assert error.value.status_code == 404


def test_public_channel_subscription_is_idempotent(monkeypatch):
    current_user = make_user(id=8, username="bob")
    channel = make_channel()
    membership = make_membership(user_id=current_user.id, role="subscriber")

    class FakeChannelRepository:
        def __init__(self, _db):
            pass

        async def get_by_slug(self, slug):
            assert slug == channel.slug
            return channel

        async def subscribe_public(self, channel_id, user_id):
            assert (channel_id, user_id) == (channel.id, current_user.id)
            return membership, False

        async def get_owner(self, _channel):
            return make_user()

        async def count_members(self, channel_id):
            assert channel_id == channel.id
            return 2

    monkeypatch.setattr(channels, "ChannelRepository", FakeChannelRepository)
    response = Response(status_code=201)

    payload = asyncio.run(
        channels.subscribe_to_public_channel(
            channel.slug,
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert response.status_code == 200
    assert payload["role"] == "subscriber"
    assert payload["subscriber_count"] == 2


def test_private_channel_requires_an_invitation_to_subscribe(monkeypatch):
    current_user = make_user(id=8, username="bob")
    channel = make_channel(visibility="private")

    class FakeChannelRepository:
        def __init__(self, _db):
            pass

        async def get_by_slug(self, slug):
            assert slug == channel.slug
            return channel

    monkeypatch.setattr(channels, "ChannelRepository", FakeChannelRepository)

    with pytest.raises(HTTPException) as error:
        asyncio.run(
            channels.subscribe_to_public_channel(
                channel.slug,
                response=Response(),
                current_user=current_user,
                db=object(),
            )
        )

    assert error.value.status_code == 403


def test_only_owner_or_admin_can_publish_and_retries_are_idempotent(monkeypatch):
    current_user = make_user()
    channel = make_channel()
    owner_membership = make_membership(role="owner")
    post = SimpleNamespace(
        id=18,
        body="A safe first publication",
        created_at=datetime(2026, 8, 15, 9, 30, tzinfo=UTC),
    )

    class FakeChannelRepository:
        def __init__(self, _db):
            pass

        async def get_by_slug(self, slug):
            assert slug == channel.slug
            return channel

        async def get_membership(self, channel_id, user_id):
            assert (channel_id, user_id) == (channel.id, current_user.id)
            return owner_membership

        async def create_post(self, channel_id, author_id, data):
            assert (channel_id, author_id) == (channel.id, current_user.id)
            assert data.client_post_id == "post-1"
            return post, False

        async def get_post_reaction_summaries(self, post_ids, user_id):
            assert post_ids == [post.id]
            assert user_id == current_user.id
            return {post.id: {"likes": 0, "dislikes": 0, "my_reaction": None}}

    monkeypatch.setattr(channels, "ChannelRepository", FakeChannelRepository)
    response = Response(status_code=201)

    payload = asyncio.run(
        channels.publish_channel_post(
            channel.slug,
            CreateChannelPostSchema(
                body="A safe first publication",
                client_post_id="post-1",
            ),
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert response.status_code == 200
    assert payload["channel"] == {"slug": channel.slug, "title": channel.title}
    assert "author" not in payload
    assert payload["likes"] == 0
    assert payload["dislikes"] == 0

    owner_membership.role = "subscriber"
    with pytest.raises(HTTPException) as error:
        asyncio.run(
            channels.publish_channel_post(
                channel.slug,
                CreateChannelPostSchema(body="Should fail"),
                response=Response(),
                current_user=current_user,
                db=object(),
            )
        )
    assert error.value.status_code == 403


def test_channel_posts_hide_publisher_identity_and_include_reaction_summary(
    monkeypatch,
):
    current_user = make_user(id=8, username="bob")
    channel = make_channel()
    membership = make_membership(user_id=current_user.id, role="subscriber")
    post = SimpleNamespace(
        id=19,
        body="A channel-signed post",
        created_at=datetime(2026, 8, 15, 10, 0, tzinfo=UTC),
    )

    class FakeChannelRepository:
        def __init__(self, _db):
            pass

        async def get_by_slug(self, slug):
            assert slug == channel.slug
            return channel

        async def get_membership(self, channel_id, user_id):
            assert (channel_id, user_id) == (channel.id, current_user.id)
            return membership

        async def list_posts(self, channel_id, *, before_id, limit):
            assert (channel_id, before_id, limit) == (channel.id, None, 30)
            return [post]

        async def get_post_reaction_summaries(self, post_ids, user_id):
            assert (post_ids, user_id) == ([post.id], current_user.id)
            return {post.id: {"likes": 3, "dislikes": 1, "my_reaction": "like"}}

    monkeypatch.setattr(channels, "ChannelRepository", FakeChannelRepository)
    response = Response()
    payload = asyncio.run(
        channels.list_channel_posts(
            channel.slug,
            response=response,
            before_id=None,
            limit=30,
            current_user=current_user,
            db=object(),
        )
    )

    assert payload == [
        {
            "id": post.id,
            "body": post.body,
            "has_image": False,
            "channel": {"slug": channel.slug, "title": channel.title},
            "likes": 3,
            "dislikes": 1,
            "my_reaction": "like",
            "created_at": post.created_at,
        }
    ]
    assert response.headers["Cache-Control"] == "no-store"


def test_channel_post_reaction_is_limited_to_a_readable_post(monkeypatch):
    current_user = make_user(id=8, username="bob")
    channel = make_channel()
    membership = make_membership(user_id=current_user.id, role="subscriber")
    post = SimpleNamespace(id=20)

    class FakeChannelRepository:
        def __init__(self, _db):
            pass

        async def get_by_slug(self, slug):
            assert slug == channel.slug
            return channel

        async def get_membership(self, channel_id, user_id):
            assert (channel_id, user_id) == (channel.id, current_user.id)
            return membership

        async def get_post(self, channel_id, post_id):
            assert (channel_id, post_id) == (channel.id, post.id)
            return post

        async def toggle_post_reaction(self, post_id, user_id, reaction):
            assert (post_id, user_id, reaction) == (post.id, current_user.id, "dislike")
            return {"likes": 2, "dislikes": 5, "my_reaction": "dislike"}

    monkeypatch.setattr(channels, "ChannelRepository", FakeChannelRepository)
    response = Response()
    payload = asyncio.run(
        channels.toggle_channel_post_reaction(
            channel.slug,
            post.id,
            UpdateChannelPostReactionSchema(reaction="dislike"),
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert payload == {"likes": 2, "dislikes": 5, "my_reaction": "dislike"}
    assert response.headers["Cache-Control"] == "no-store"


def test_channel_slug_and_post_body_are_validated():
    assert (
        CreateChannelSchema(slug="  Voiden_News  ", title="News").slug == "voiden_news"
    )

    with pytest.raises(ValidationError):
        CreateChannelSchema(slug="not allowed", title="News")
    with pytest.raises(ValidationError):
        CreateChannelPostSchema(body="   ")


def test_channel_routes_require_authenticated_user():
    for route in channels.router.routes:
        dependency_calls = {
            dependency.call for dependency in route.dependant.dependencies
        }
        assert get_current_user in dependency_calls


@pytest.mark.parametrize("role", [None, "subscriber"])
def test_private_post_image_is_only_readable_to_members(monkeypatch, role):
    user = make_user()
    channel = make_channel(visibility="private")
    image = b"\x89PNG\r\n\x1a\n" + bytes(8)

    class Repo:
        def __init__(self, _db):
            pass

        async def get_by_slug(self, slug):
            assert slug == channel.slug
            return channel

        async def get_membership(self, _channel_id, _user_id):
            return make_membership(role=role) if role else None

        async def get_post_image(self, channel_id, post_id):
            assert role and (channel_id, post_id) == (channel.id, 19)
            return "data:image/png;base64,iVBORw0KGgoAAAAAAAAAAA=="

    monkeypatch.setattr(channels, "ChannelRepository", Repo)
    request = channels.get_channel_post_image(channel.slug, 19, user, db=object())
    if not role:
        with pytest.raises(HTTPException) as rejection:
            asyncio.run(request)
        assert rejection.value.status_code == 404
    else:
        response = asyncio.run(request)
        assert response.body == image
        assert response.media_type == "image/png"
        assert response.headers["Cache-Control"] == "no-store"


def test_photo_post_can_omit_text_and_rejects_non_raster_content():
    photo = "data:image/png;base64,iVBORw0KGgoAAAAAAAAAAA=="
    assert CreateChannelPostSchema(image_data_url=photo).body == ""
    with pytest.raises(ValidationError):
        CreateChannelPostSchema(image_data_url="data:image/svg+xml;base64,PHN2Zy8+")
