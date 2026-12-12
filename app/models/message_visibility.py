from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class MessageVisibilityTable(Base):
    """A user-owned record that hides one message only for its owner."""

    __tablename__ = "message_visibility"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "message_id",
            name="uq_message_visibility_user_message",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    message_id: Mapped[int] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    hidden_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
