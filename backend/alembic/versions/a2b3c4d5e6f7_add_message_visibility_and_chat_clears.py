"""add message visibility and per-user chat clears

Revision ID: a2b3c4d5e6f7
Revises: f1a2b3c4d5e6
Create Date: 2026-08-13 14:20:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a2b3c4d5e6f7"
down_revision: str | Sequence[str] | None = "f1a2b3c4d5e6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "chat_preferences",
        sa.Column("cleared_at", sa.DateTime(), nullable=True),
    )
    op.create_table(
        "message_visibility",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("message_id", sa.Integer(), nullable=False),
        sa.Column("hidden_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["message_id"], ["messages.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "user_id",
            "message_id",
            name="uq_message_visibility_user_message",
        ),
    )
    op.create_index(
        op.f("ix_message_visibility_message_id"),
        "message_visibility",
        ["message_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_message_visibility_user_id"),
        "message_visibility",
        ["user_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_message_visibility_user_id"), table_name="message_visibility"
    )
    op.drop_index(
        op.f("ix_message_visibility_message_id"), table_name="message_visibility"
    )
    op.drop_table("message_visibility")
    op.drop_column("chat_preferences", "cleared_at")
