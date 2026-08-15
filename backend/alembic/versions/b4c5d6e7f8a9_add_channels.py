"""add channels, channel memberships and text posts

Revision ID: b4c5d6e7f8a9
Revises: a2b3c4d5e6f7
Create Date: 2026-08-15 09:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b4c5d6e7f8a9"
down_revision: str | Sequence[str] | None = "a2b3c4d5e6f7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "channels",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("owner_id", sa.Integer(), nullable=False),
        sa.Column("slug", sa.String(length=64), nullable=False),
        sa.Column("title", sa.String(length=80), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("visibility", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "visibility IN ('public', 'private')",
            name="ck_channels_visibility",
        ),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_channels_owner_id"), "channels", ["owner_id"])
    op.create_index(op.f("ix_channels_slug"), "channels", ["slug"], unique=True)

    op.create_table(
        "channel_memberships",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("channel_id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(length=16), nullable=False),
        sa.Column("joined_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "role IN ('owner', 'admin', 'subscriber')",
            name="ck_channel_memberships_role",
        ),
        sa.ForeignKeyConstraint(["channel_id"], ["channels.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "channel_id",
            "user_id",
            name="uq_channel_memberships_channel_user",
        ),
    )
    op.create_index(
        op.f("ix_channel_memberships_channel_id"),
        "channel_memberships",
        ["channel_id"],
    )
    op.create_index(
        op.f("ix_channel_memberships_user_id"),
        "channel_memberships",
        ["user_id"],
    )

    op.create_table(
        "channel_posts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("channel_id", sa.String(length=36), nullable=False),
        sa.Column("author_id", sa.Integer(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("client_post_id", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "length(trim(body)) > 0",
            name="ck_channel_posts_non_blank_body",
        ),
        sa.ForeignKeyConstraint(["author_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["channel_id"], ["channels.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "channel_id",
            "client_post_id",
            name="uq_channel_posts_channel_client_post",
        ),
    )
    op.create_index(op.f("ix_channel_posts_author_id"), "channel_posts", ["author_id"])
    op.create_index(
        op.f("ix_channel_posts_channel_id"), "channel_posts", ["channel_id"]
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_channel_posts_channel_id"), table_name="channel_posts")
    op.drop_index(op.f("ix_channel_posts_author_id"), table_name="channel_posts")
    op.drop_table("channel_posts")
    op.drop_index(
        op.f("ix_channel_memberships_user_id"), table_name="channel_memberships"
    )
    op.drop_index(
        op.f("ix_channel_memberships_channel_id"), table_name="channel_memberships"
    )
    op.drop_table("channel_memberships")
    op.drop_index(op.f("ix_channels_slug"), table_name="channels")
    op.drop_index(op.f("ix_channels_owner_id"), table_name="channels")
    op.drop_table("channels")
