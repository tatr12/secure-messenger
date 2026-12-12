from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ContactTable(Base):
    """One-way address-book entry owned by a VØIDEN user."""

    __tablename__ = "contacts"
    __table_args__ = (
        UniqueConstraint(
            "owner_id",
            "contact_id",
            name="uq_contacts_owner_contact",
        ),
        CheckConstraint(
            "owner_id <> contact_id",
            name="ck_contacts_distinct_users",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    contact_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime,
        default=datetime.utcnow,
        nullable=False,
    )
