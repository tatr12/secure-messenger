"""add channel post likes and dislikes

Revision ID: c5d6e7f8a9b0
Revises: b4c5d6e7f8a9
Create Date: 2026-08-15 14:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c5d6e7f8a9b0"
down_revision: str | Sequence[str] | None = "b4c5d6e7f8a9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "channel_post_reactions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("post_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("reaction", sa.String(length=8), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(
            "reaction IN ('like', 'dislike')",
            name="ck_channel_post_reactions_reaction",
        ),
        sa.ForeignKeyConstraint(["post_id"], ["channel_posts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "post_id",
            "user_id",
            name="uq_channel_post_reactions_post_user",
        ),
    )
    op.create_index(
        op.f("ix_channel_post_reactions_post_id"),
        "channel_post_reactions",
        ["post_id"],
    )
    op.create_index(
        op.f("ix_channel_post_reactions_user_id"),
        "channel_post_reactions",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_channel_post_reactions_user_id"),
        table_name="channel_post_reactions",
    )
    op.drop_index(
        op.f("ix_channel_post_reactions_post_id"),
        table_name="channel_post_reactions",
    )
    op.drop_table("channel_post_reactions")
