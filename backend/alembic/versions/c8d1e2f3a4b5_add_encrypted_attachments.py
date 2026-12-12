"""add encrypted attachments

Revision ID: c8d1e2f3a4b5
Revises: b7a4c9d2e601
Create Date: 2026-07-31 11:15:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c8d1e2f3a4b5"
down_revision: str | Sequence[str] | None = "b7a4c9d2e601"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "encrypted_attachments",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("sender", sa.String(), nullable=False),
        sa.Column("receiver", sa.String(), nullable=False),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column("ciphertext_size", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_encrypted_attachments_sender"),
        "encrypted_attachments",
        ["sender"],
        unique=False,
    )
    op.create_index(
        op.f("ix_encrypted_attachments_receiver"),
        "encrypted_attachments",
        ["receiver"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_encrypted_attachments_receiver"),
        table_name="encrypted_attachments",
    )
    op.drop_index(
        op.f("ix_encrypted_attachments_sender"),
        table_name="encrypted_attachments",
    )
    op.drop_table("encrypted_attachments")
