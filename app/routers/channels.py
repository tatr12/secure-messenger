import base64

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.repositories import ChannelRepository, ChannelSlugConflictError, UserRepository
from app.schemas import (
    ChannelMembershipResponseSchema,
    ChannelPostReactionResponseSchema,
    ChannelPostResponseSchema,
    ChannelResponseSchema,
    CreateChannelPostSchema,
    CreateChannelSchema,
    UpdateChannelPostReactionSchema,
)

router = APIRouter(prefix="/channels", tags=["Channels"])
PUBLISHER_ROLES = {"owner", "admin"}


def _serialize_post(post, channel, reaction_summary: dict | None = None) -> dict:
    summary = reaction_summary or {}
    return {
        "id": post.id,
        "body": post.body,
        "has_image": getattr(post, "has_image", False),
        "channel": {
            "slug": channel.slug,
            "title": channel.title,
        },
        "likes": summary.get("likes", 0),
        "dislikes": summary.get("dislikes", 0),
        "my_reaction": summary.get("my_reaction"),
        "created_at": post.created_at,
    }


async def _serialize_channel(
    repository: ChannelRepository,
    channel,
    membership,
) -> dict:
    owner = await repository.get_owner(channel)
    if owner is None:
        raise RuntimeError("Channel owner is missing")

    return {
        "id": channel.id,
        "slug": channel.slug,
        "title": channel.title,
        "description": channel.description,
        "visibility": channel.visibility,
        "owner": {
            "username": owner.username,
            "display_name": owner.display_name,
            "avatar_url": owner.avatar_url,
        },
        "subscriber_count": await repository.count_members(channel.id),
        "is_subscribed": membership is not None,
        "role": membership.role if membership is not None else None,
        "created_at": channel.created_at,
        "updated_at": channel.updated_at,
    }


async def _get_readable_channel(
    repository: ChannelRepository,
    slug: str,
    current_user,
):
    channel = await repository.get_by_slug(slug)
    if channel is None:
        raise HTTPException(status_code=404, detail="Channel not found")

    membership = await repository.get_membership(channel.id, current_user.id)
    if channel.visibility == "private" and membership is None:
        # Do not reveal a private channel's existence to non-members.
        raise HTTPException(status_code=404, detail="Channel not found")
    return channel, membership


async def _get_manageable_private_channel(
    repository: ChannelRepository,
    slug: str,
    current_user,
):
    channel, membership = await _get_readable_channel(repository, slug, current_user)
    if channel.visibility != "private":
        raise HTTPException(
            status_code=400,
            detail="Member invitations are available only for private channels",
        )
    if membership is None or membership.role not in PUBLISHER_ROLES:
        raise HTTPException(
            status_code=403, detail="Channel management permission required"
        )
    return channel


@router.post(
    "",
    response_model=ChannelResponseSchema,
    status_code=status.HTTP_201_CREATED,
)
async def create_channel(
    data: CreateChannelSchema,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    try:
        channel, membership = await repository.create(data, current_user.id)
    except ChannelSlugConflictError as error:
        raise HTTPException(
            status_code=409, detail="Channel slug is already taken"
        ) from error
    return await _serialize_channel(repository, channel, membership)


@router.get("", response_model=list[ChannelResponseSchema])
async def list_public_channels(
    response: Response,
    query: str | None = Query(default=None, max_length=80),
    limit: int = Query(default=20, ge=1, le=50),
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    channels = await repository.list_public(
        query=query.strip() if query else None, limit=limit
    )
    payload = []
    for channel in channels:
        membership = await repository.get_membership(channel.id, current_user.id)
        payload.append(await _serialize_channel(repository, channel, membership))
    return payload


@router.get("/mine", response_model=list[ChannelResponseSchema])
async def list_my_channels(
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    memberships = await repository.list_for_user(current_user.id)
    return [
        await _serialize_channel(repository, channel, membership)
        for membership, channel in memberships
    ]


@router.get("/{slug}", response_model=ChannelResponseSchema)
async def get_channel(
    slug: str,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    channel, membership = await _get_readable_channel(repository, slug, current_user)
    return await _serialize_channel(repository, channel, membership)


@router.post("/{slug}/subscribe", response_model=ChannelResponseSchema)
async def subscribe_to_public_channel(
    slug: str,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    channel = await repository.get_by_slug(slug)
    if channel is None:
        raise HTTPException(status_code=404, detail="Channel not found")
    if channel.visibility != "public":
        raise HTTPException(
            status_code=403, detail="Private channel invitation required"
        )

    membership, created = await repository.subscribe_public(channel.id, current_user.id)
    if not created:
        response.status_code = status.HTTP_200_OK
    return await _serialize_channel(repository, channel, membership)


@router.delete("/{slug}/subscribe", status_code=status.HTTP_204_NO_CONTENT)
async def unsubscribe_from_channel(
    slug: str,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    channel, _ = await _get_readable_channel(repository, slug, current_user)
    try:
        membership = await repository.unsubscribe(channel.id, current_user.id)
    except ValueError as error:
        raise HTTPException(
            status_code=409, detail="Channel owner cannot unsubscribe"
        ) from error
    if membership is None:
        raise HTTPException(status_code=404, detail="Channel subscription not found")


@router.post(
    "/{slug}/members/{username}",
    response_model=ChannelMembershipResponseSchema,
    status_code=status.HTTP_201_CREATED,
)
async def invite_to_private_channel(
    slug: str,
    username: str,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    channel = await _get_manageable_private_channel(repository, slug, current_user)
    user = await UserRepository(db).get_by_username(username)
    if user is None or not user.is_active:
        raise HTTPException(status_code=404, detail="User not found")

    membership, created = await repository.add_private_member(channel.id, user.id)
    if not created:
        response.status_code = status.HTTP_200_OK
    return {
        "username": user.username,
        "display_name": user.display_name,
        "avatar_url": user.avatar_url,
        "role": membership.role,
        "joined_at": membership.joined_at,
    }


@router.get("/{slug}/posts", response_model=list[ChannelPostResponseSchema])
async def list_channel_posts(
    slug: str,
    response: Response,
    before_id: int | None = Query(default=None, ge=1),
    limit: int = Query(default=30, ge=1, le=100),
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    channel, _ = await _get_readable_channel(repository, slug, current_user)
    posts = await repository.list_posts(
        channel.id,
        before_id=before_id,
        limit=limit,
    )
    reaction_summaries = await repository.get_post_reaction_summaries(
        [post.id for post in posts],
        current_user.id,
    )
    return [
        _serialize_post(post, channel, reaction_summaries.get(post.id))
        for post in posts
    ]


@router.get("/{slug}/posts/{post_id}/image")
async def get_channel_post_image(
    slug: str,
    post_id: int,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    repository = ChannelRepository(db)
    channel, _ = await _get_readable_channel(repository, slug, current_user)
    image = await repository.get_post_image(channel.id, post_id)
    if not image:
        raise HTTPException(status_code=404, detail="Post image not found")

    prefix, data = image.split(",", 1)
    return Response(
        base64.b64decode(data),
        media_type=prefix.removeprefix("data:").removesuffix(";base64"),
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.post(
    "/{slug}/posts",
    response_model=ChannelPostResponseSchema,
    status_code=status.HTTP_201_CREATED,
)
async def publish_channel_post(
    slug: str,
    data: CreateChannelPostSchema,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    channel, membership = await _get_readable_channel(repository, slug, current_user)
    if membership is None or membership.role not in PUBLISHER_ROLES:
        raise HTTPException(status_code=403, detail="Publishing permission required")

    post, created = await repository.create_post(channel.id, current_user.id, data)
    if not created:
        response.status_code = status.HTTP_200_OK
    reaction_summaries = await repository.get_post_reaction_summaries(
        [post.id],
        current_user.id,
    )
    return _serialize_post(post, channel, reaction_summaries.get(post.id))


@router.put(
    "/{slug}/posts/{post_id}/reaction",
    response_model=ChannelPostReactionResponseSchema,
)
async def toggle_channel_post_reaction(
    slug: str,
    post_id: int,
    data: UpdateChannelPostReactionSchema,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    repository = ChannelRepository(db)
    channel, _ = await _get_readable_channel(repository, slug, current_user)
    post = await repository.get_post(channel.id, post_id)
    if post is None:
        raise HTTPException(status_code=404, detail="Channel post not found")
    return await repository.toggle_post_reaction(
        post.id, current_user.id, data.reaction
    )
