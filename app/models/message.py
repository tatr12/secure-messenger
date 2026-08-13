from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class MessageTable(Base):
    __tablename__ = "messages"
    __table_args__ = (
        UniqueConstraint(
            "sender",
            "client_message_id",
            name="uq_messages_sender_client_message_id",
        ),
        CheckConstraint(
            "(protocol_version = 1 AND sender_key_id IS NULL "
            "AND recipient_key_id IS NULL) OR "
            "(protocol_version = 2 AND sender_key_id IS NOT NULL "
            "AND recipient_key_id IS NOT NULL)",
            name="ck_messages_e2ee_key_metadata",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sender: Mapped[str] = mapped_column(String, index=True, nullable=False)
    receiver: Mapped[str] = mapped_column(String, index=True, nullable=False)
    client_message_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ciphertext: Mapped[str] = mapped_column(Text, nullable=False)
    iv: Mapped[str] = mapped_column(Text, nullable=False)
    protocol_version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default="1",
    )
    sender_key_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("user_e2ee_keys.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    recipient_key_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("user_e2ee_keys.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    time_str: Mapped[str] = mapped_column(String, nullable=False)
    status: Mapped[str] = mapped_column(String, default="sent")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    read_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
