from datetime import datetime
from uuid import uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class UserE2EEKeyTable(Base):
    """An immutable identity-key record retained for E2EE history."""

    __tablename__ = "user_e2ee_keys"
    __table_args__ = (
        CheckConstraint(
            "status IN ('active', 'retired', 'revoked')",
            name="ck_user_e2ee_keys_status",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    user_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    public_key: Mapped[dict] = mapped_column(JSON, nullable=False)
    fingerprint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    encrypted_private_key: Mapped[str] = mapped_column(Text, nullable=False)
    private_key_iv: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    created_at: Mapped[datetime] = mapped_column(
        DateTime,
        nullable=False,
        default=datetime.utcnow,
    )
    retired_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
