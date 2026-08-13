"""add message key metadata

Revision ID: e0f1a2b3c4d5
Revises: d9e2f4a6b8c0
Create Date: 2026-08-13 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e0f1a2b3c4d5"
down_revision: str | Sequence[str] | None = "d9e2f4a6b8c0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "messages",
        sa.Column(
            "protocol_version",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("1"),
        ),
    )
    op.add_column(
        "messages",
        sa.Column("sender_key_id", sa.String(length=36), nullable=True),
    )
    op.add_column(
        "messages",
        sa.Column("recipient_key_id", sa.String(length=36), nullable=True),
    )
    op.create_check_constraint(
        "ck_messages_e2ee_key_metadata",
        "messages",
        "(protocol_version = 1 AND sender_key_id IS NULL "
        "AND recipient_key_id IS NULL) OR "
        "(protocol_version = 2 AND sender_key_id IS NOT NULL "
        "AND recipient_key_id IS NOT NULL)",
    )
    op.create_foreign_key(
        "fk_messages_sender_key_id_user_e2ee_keys",
        "messages",
        "user_e2ee_keys",
        ["sender_key_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_foreign_key(
        "fk_messages_recipient_key_id_user_e2ee_keys",
        "messages",
        "user_e2ee_keys",
        ["recipient_key_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index(
        op.f("ix_messages_sender_key_id"),
        "messages",
        ["sender_key_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_messages_recipient_key_id"),
        "messages",
        ["recipient_key_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_messages_recipient_key_id"), table_name="messages")
    op.drop_index(op.f("ix_messages_sender_key_id"), table_name="messages")
    op.drop_constraint(
        "fk_messages_recipient_key_id_user_e2ee_keys",
        "messages",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_messages_sender_key_id_user_e2ee_keys",
        "messages",
        type_="foreignkey",
    )
    op.drop_constraint(
        "ck_messages_e2ee_key_metadata",
        "messages",
        type_="check",
    )
    op.drop_column("messages", "recipient_key_id")
    op.drop_column("messages", "sender_key_id")
    op.drop_column("messages", "protocol_version")
