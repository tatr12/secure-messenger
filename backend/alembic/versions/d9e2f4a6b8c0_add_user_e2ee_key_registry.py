"""add user E2EE key registry

Revision ID: d9e2f4a6b8c0
Revises: c8d1e2f3a4b5
Create Date: 2026-08-13 11:00:00.000000

"""

import hashlib
import json
from datetime import datetime
from typing import Any, Sequence
from uuid import uuid4

import sqlalchemy as sa
from alembic import op

revision: str = "d9e2f4a6b8c0"
down_revision: str | Sequence[str] | None = "c8d1e2f3a4b5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def public_key_fingerprint(public_key: dict[str, Any]) -> str | None:
    """Match the frontend's canonical SHA-256 fingerprint contract."""
    if (
        public_key.get("kty") != "EC"
        or public_key.get("crv") != "P-256"
        or not isinstance(public_key.get("x"), str)
        or not isinstance(public_key.get("y"), str)
        or not public_key["x"]
        or not public_key["y"]
    ):
        return None

    canonical_key = json.dumps(
        {
            "crv": public_key["crv"],
            "kty": public_key["kty"],
            "x": public_key["x"],
            "y": public_key["y"],
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical_key.encode("utf-8")).hexdigest()


def upgrade() -> None:
    op.create_table(
        "user_e2ee_keys",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("public_key", sa.JSON(), nullable=False),
        sa.Column("fingerprint", sa.String(length=64), nullable=True),
        sa.Column("encrypted_private_key", sa.Text(), nullable=False),
        sa.Column("private_key_iv", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("retired_at", sa.DateTime(), nullable=True),
        sa.Column("revoked_at", sa.DateTime(), nullable=True),
        sa.CheckConstraint(
            "status IN ('active', 'retired', 'revoked')",
            name="ck_user_e2ee_keys_status",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_user_e2ee_keys_user_id"),
        "user_e2ee_keys",
        ["user_id"],
        unique=False,
    )
    op.add_column(
        "users",
        sa.Column("active_e2ee_key_id", sa.String(length=36), nullable=True),
    )

    bind = op.get_bind()
    users = bind.execute(
        sa.text(
            "SELECT id, public_key, encrypted_private_key, private_key_iv, "
            "created_at FROM users"
        )
    ).mappings()
    key_table = sa.table(
        "user_e2ee_keys",
        sa.column("id", sa.String),
        sa.column("user_id", sa.Integer),
        sa.column("public_key", sa.JSON),
        sa.column("fingerprint", sa.String),
        sa.column("encrypted_private_key", sa.Text),
        sa.column("private_key_iv", sa.Text),
        sa.column("status", sa.String),
        sa.column("created_at", sa.DateTime),
    )

    for user in users:
        key_id = str(uuid4())
        public_key = user["public_key"]
        if isinstance(public_key, str):
            public_key = json.loads(public_key)
        op.bulk_insert(
            key_table,
            [
                {
                    "id": key_id,
                    "user_id": user["id"],
                    "public_key": public_key,
                    "fingerprint": public_key_fingerprint(public_key),
                    "encrypted_private_key": user["encrypted_private_key"],
                    "private_key_iv": user["private_key_iv"],
                    "status": "active",
                    "created_at": user["created_at"] or datetime.utcnow(),
                }
            ],
        )
        bind.execute(
            sa.text(
                "UPDATE users SET active_e2ee_key_id = :key_id " "WHERE id = :user_id"
            ),
            {"key_id": key_id, "user_id": user["id"]},
        )

    op.create_foreign_key(
        "fk_users_active_e2ee_key_id_user_e2ee_keys",
        "users",
        "user_e2ee_keys",
        ["active_e2ee_key_id"],
        ["id"],
        ondelete="RESTRICT",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_users_active_e2ee_key_id_user_e2ee_keys",
        "users",
        type_="foreignkey",
    )
    op.drop_column("users", "active_e2ee_key_id")
    op.drop_index(op.f("ix_user_e2ee_keys_user_id"), table_name="user_e2ee_keys")
    op.drop_table("user_e2ee_keys")
