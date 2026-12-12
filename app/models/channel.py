from datetime import datetime
from uuid import uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, column_property, mapped_column

from app.database import Base


class ChannelTable(Base):
    """A server-controlled broadcast channel, separate from E2EE direct chats."""

    __tablename__ = "channels"
    __table_args__ = (
        CheckConstraint(
            "visibility IN ('public', 'private')",
            name="ck_channels_visibility",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    owner_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    slug: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    visibility: Mapped[str] = mapped_column(
        String(16), default="public", nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime,
        default=datetime.utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
        nullable=False,
    )


class ChannelMembershipTable(Base):
    """A user's explicit channel access and publishing role."""

    __tablename__ = "channel_memberships"
    __table_args__ = (
        UniqueConstraint(
            "channel_id",
            "user_id",
            name="uq_channel_memberships_channel_user",
        ),
        CheckConstraint(
            "role IN ('owner', 'admin', 'subscriber')",
            name="ck_channel_memberships_role",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    channel_id: Mapped[str] = mapped_column(
        ForeignKey("channels.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    role: Mapped[str] = mapped_column(String(16), default="subscriber", nullable=False)
    joined_at: Mapped[datetime] = mapped_column(
        DateTime,
        default=datetime.utcnow,
        nullable=False,
    )


class ChannelPostTable(Base):
    """An append-only publication in a channel (not an E2EE message)."""

    __tablename__ = "channel_posts"
    __table_args__ = (
        UniqueConstraint(
            "channel_id",
            "client_post_id",
            name="uq_channel_posts_channel_client_post",
        ),
        CheckConstraint(
            "length(trim(body)) > 0 OR image_data_url IS NOT NULL",
            name="ck_channel_posts_body_or_image",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    channel_id: Mapped[str] = mapped_column(
        ForeignKey("channels.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    author_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    body: Mapped[str] = mapped_column(Text, nullable=False)
    image_data_url: Mapped[str | None] = mapped_column(Text, deferred=True)
    has_image = column_property(image_data_url.column.is_not(None))
    client_post_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime,
        default=datetime.utcnow,
        nullable=False,
    )


class ChannelPostReactionTable(Base):
    """One audience reaction per user for each channel publication."""

    __tablename__ = "channel_post_reactions"
    __table_args__ = (
        UniqueConstraint(
            "post_id",
            "user_id",
            name="uq_channel_post_reactions_post_user",
        ),
        CheckConstraint(
            "reaction IN ('like', 'dislike')",
            name="ck_channel_post_reactions_reaction",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    post_id: Mapped[int] = mapped_column(
        ForeignKey("channel_posts.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    reaction: Mapped[str] = mapped_column(String(8), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime,
        default=datetime.utcnow,
        nullable=False,
    )
