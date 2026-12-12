import hmac
from datetime import UTC, datetime

from sqlalchemy import and_, case, delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.e2ee_keys import get_public_key_fingerprint
from app.key_envelopes import serialize_key_envelope_v2
from app.models import (
    AuthSessionTable,
    ChatPreferenceTable,
    ChannelMembershipTable,
    ChannelPostReactionTable,
    ChannelPostTable,
    ChannelTable,
    ContactTable,
    EncryptedAttachmentTable,
    MessageTable,
    MessageVisibilityTable,
    UserE2EEKeyTable,
    UserTable,
)
from app.schemas import (
    CreateChannelPostSchema,
    CreateChannelSchema,
    KeyEnvelopeV2Schema,
    RegisterSchema,
    UpdateChatPreferenceSchema,
)
from app.security import hash_password


class AttachmentConflictError(Exception):
    pass


class ChannelSlugConflictError(Exception):
    pass


class UserRepository:
    """Класс для изоляции SQL-запросов к таблице Пользователей"""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_by_username(self, username: str) -> UserTable:
        stmt = select(UserTable).where(UserTable.username == username)
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def get_by_email(self, email: str) -> UserTable:
        stmt = select(UserTable).where(UserTable.email == email)
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def get_by_id(self, user_id: int) -> UserTable:
        stmt = select(UserTable).where(UserTable.id == user_id)
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def create_user(self, data: RegisterSchema) -> UserTable:
        user_data = data.model_dump(
            exclude={
                "password",
                "key_envelope",
                "encrypted_private_key",
                "private_key_iv",
            }
        )
        if data.key_envelope:
            encrypted_private_key, private_key_iv = serialize_key_envelope_v2(
                data.key_envelope
            )
        else:
            encrypted_private_key = data.encrypted_private_key
            private_key_iv = data.private_key_iv

        new_user = UserTable(
            **user_data,
            encrypted_private_key=encrypted_private_key,
            private_key_iv=private_key_iv,
            password_hash=hash_password(data.password),
        )
        self.db.add(new_user)
        await self.db.flush()

        active_key = UserE2EEKeyTable(
            user_id=new_user.id,
            public_key=new_user.public_key,
            fingerprint=get_public_key_fingerprint(new_user.public_key),
            encrypted_private_key=encrypted_private_key,
            private_key_iv=private_key_iv,
        )
        self.db.add(active_key)
        await self.db.flush()
        new_user.active_e2ee_key_id = active_key.id
        await self.db.commit()
        return new_user

    async def verify_user(self, user: UserTable) -> None:
        user.is_verified = True
        await self.db.commit()

    async def update_key_envelope(
        self,
        user: UserTable,
        envelope: KeyEnvelopeV2Schema,
    ) -> UserTable:
        encrypted_private_key, private_key_iv = serialize_key_envelope_v2(envelope)
        active_key = await self.get_active_e2ee_key(user)
        if active_key is None:
            raise RuntimeError("Active E2EE key record is missing")

        user.encrypted_private_key = encrypted_private_key
        user.private_key_iv = private_key_iv
        active_key.encrypted_private_key = encrypted_private_key
        active_key.private_key_iv = private_key_iv
        await self.db.commit()
        await self.db.refresh(user)
        return user

    async def rotate_e2ee_key(
        self,
        user: UserTable,
        public_key: dict,
        envelope: KeyEnvelopeV2Schema,
    ) -> tuple[UserE2EEKeyTable, UserE2EEKeyTable]:
        """Atomically retire the active key and install a distinct replacement."""
        fingerprint = get_public_key_fingerprint(public_key)
        if fingerprint is None:
            raise ValueError("Invalid E2EE public key")

        locked_user_stmt = (
            select(UserTable).where(UserTable.id == user.id).with_for_update()
        )
        locked_user_result = await self.db.execute(locked_user_stmt)
        locked_user = locked_user_result.scalars().first()
        if locked_user is None:
            raise RuntimeError("Authenticated user no longer exists")

        active_key = await self.get_active_e2ee_key(locked_user)
        if active_key is None:
            raise RuntimeError("Active E2EE key record is missing")
        if hmac.compare_digest(active_key.fingerprint or "", fingerprint):
            raise ValueError("Replacement E2EE key must differ from the active key")

        encrypted_private_key, private_key_iv = serialize_key_envelope_v2(envelope)
        replacement_key = UserE2EEKeyTable(
            user_id=locked_user.id,
            public_key=public_key,
            fingerprint=fingerprint,
            encrypted_private_key=encrypted_private_key,
            private_key_iv=private_key_iv,
            status="active",
        )
        self.db.add(replacement_key)
        await self.db.flush()

        now = datetime.now(UTC).replace(tzinfo=None)
        active_key.status = "retired"
        active_key.retired_at = now
        locked_user.active_e2ee_key_id = replacement_key.id
        locked_user.public_key = public_key
        locked_user.encrypted_private_key = encrypted_private_key
        locked_user.private_key_iv = private_key_iv
        await self.db.commit()
        await self.db.refresh(locked_user)
        await self.db.refresh(replacement_key)
        return replacement_key, active_key

    async def get_active_e2ee_key(
        self,
        user: UserTable,
    ) -> UserE2EEKeyTable | None:
        if not user.active_e2ee_key_id:
            return None

        stmt = select(UserE2EEKeyTable).where(
            UserE2EEKeyTable.id == user.active_e2ee_key_id,
            UserE2EEKeyTable.user_id == user.id,
            UserE2EEKeyTable.status == "active",
        )
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def get_e2ee_key_by_id(
        self,
        user: UserTable,
        key_id: str,
    ) -> UserE2EEKeyTable | None:
        stmt = select(UserE2EEKeyTable).where(
            UserE2EEKeyTable.id == key_id,
            UserE2EEKeyTable.user_id == user.id,
        )
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def list_e2ee_keys(self, user: UserTable) -> list[UserE2EEKeyTable]:
        stmt = (
            select(UserE2EEKeyTable)
            .where(UserE2EEKeyTable.user_id == user.id)
            .order_by(UserE2EEKeyTable.created_at.asc())
        )
        result = await self.db.execute(stmt)
        return result.scalars().all()

    async def search_users(self, query: str, exclude: str) -> list[UserTable]:
        q_filter = f"%{query.lower()}%"
        stmt = (
            select(UserTable)
            .where(UserTable.username.ilike(q_filter), UserTable.username != exclude)
            .limit(5)
        )
        result = await self.db.execute(stmt)
        return result.scalars().all()

    async def update_user_profile(
        self, username: str, display_name: str, bio: str
    ) -> UserTable:
        db_user = await self.get_by_username(username)
        if db_user:
            db_user.display_name = display_name
            db_user.bio = bio
            await self.db.commit()
        return db_user

    async def update_user_avatar(
        self,
        username: str,
        avatar_url: str | None,
    ) -> UserTable | None:
        db_user = await self.get_by_username(username)
        if db_user:
            db_user.avatar_url = avatar_url
            await self.db.commit()
            await self.db.refresh(db_user)
        return db_user


class ContactRepository:
    """Persistence for one-way user-owned address-book entries."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def list_for_owner(
        self,
        owner_id: int,
    ) -> list[tuple[ContactTable, UserTable]]:
        stmt = (
            select(ContactTable, UserTable)
            .join(UserTable, UserTable.id == ContactTable.contact_id)
            .where(ContactTable.owner_id == owner_id)
            .order_by(func.lower(UserTable.display_name), UserTable.username)
        )
        result = await self.db.execute(stmt)
        return list(result.all())

    async def get_for_owner(
        self,
        owner_id: int,
        contact_id: int,
    ) -> ContactTable | None:
        stmt = select(ContactTable).where(
            ContactTable.owner_id == owner_id,
            ContactTable.contact_id == contact_id,
        )
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def add_for_owner(
        self,
        owner_id: int,
        contact_id: int,
    ) -> tuple[ContactTable, bool]:
        if owner_id == contact_id:
            raise ValueError("Cannot add the current user as a contact")

        existing = await self.get_for_owner(owner_id, contact_id)
        if existing is not None:
            return existing, False

        contact = ContactTable(owner_id=owner_id, contact_id=contact_id)
        self.db.add(contact)
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            existing = await self.get_for_owner(owner_id, contact_id)
            if existing is None:
                raise
            return existing, False

        await self.db.refresh(contact)
        return contact, True

    async def remove_for_owner(self, owner_id: int, contact_id: int) -> bool:
        stmt = (
            select(ContactTable)
            .where(
                ContactTable.owner_id == owner_id,
                ContactTable.contact_id == contact_id,
            )
            .with_for_update()
        )
        result = await self.db.execute(stmt)
        contact = result.scalars().first()
        if contact is None:
            return False

        await self.db.delete(contact)
        await self.db.commit()
        return True


class ChannelRepository:
    """Persistence for server-controlled public and private channels."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_by_slug(self, slug: str) -> ChannelTable | None:
        result = await self.db.execute(
            select(ChannelTable).where(ChannelTable.slug == slug)
        )
        return result.scalars().first()

    async def get_owner(self, channel: ChannelTable) -> UserTable | None:
        return await self.db.get(UserTable, channel.owner_id)

    async def get_membership(
        self,
        channel_id: str,
        user_id: int,
    ) -> ChannelMembershipTable | None:
        result = await self.db.execute(
            select(ChannelMembershipTable).where(
                ChannelMembershipTable.channel_id == channel_id,
                ChannelMembershipTable.user_id == user_id,
            )
        )
        return result.scalars().first()

    async def count_members(self, channel_id: str) -> int:
        result = await self.db.execute(
            select(func.count(ChannelMembershipTable.id)).where(
                ChannelMembershipTable.channel_id == channel_id
            )
        )
        return int(result.scalar_one())

    async def list_public(
        self,
        *,
        query: str | None,
        limit: int,
    ) -> list[ChannelTable]:
        stmt = select(ChannelTable).where(ChannelTable.visibility == "public")
        if query:
            query_filter = f"%{query.lower()}%"
            stmt = stmt.where(
                or_(
                    ChannelTable.slug.ilike(query_filter),
                    ChannelTable.title.ilike(query_filter),
                )
            )
        result = await self.db.execute(
            stmt.order_by(ChannelTable.created_at.desc()).limit(limit)
        )
        return list(result.scalars().all())

    async def list_for_user(
        self,
        user_id: int,
    ) -> list[tuple[ChannelMembershipTable, ChannelTable]]:
        result = await self.db.execute(
            select(ChannelMembershipTable, ChannelTable)
            .join(ChannelTable, ChannelTable.id == ChannelMembershipTable.channel_id)
            .where(ChannelMembershipTable.user_id == user_id)
            .order_by(ChannelMembershipTable.joined_at.desc())
        )
        return list(result.all())

    async def create(
        self,
        data: CreateChannelSchema,
        owner_id: int,
    ) -> tuple[ChannelTable, ChannelMembershipTable]:
        if await self.get_by_slug(data.slug):
            raise ChannelSlugConflictError

        channel = ChannelTable(
            owner_id=owner_id,
            slug=data.slug,
            title=data.title,
            description=data.description,
            visibility=data.visibility,
        )
        self.db.add(channel)
        try:
            await self.db.flush()
            membership = ChannelMembershipTable(
                channel_id=channel.id,
                user_id=owner_id,
                role="owner",
            )
            self.db.add(membership)
            await self.db.commit()
        except IntegrityError as error:
            await self.db.rollback()
            raise ChannelSlugConflictError from error

        await self.db.refresh(channel)
        await self.db.refresh(membership)
        return channel, membership

    async def subscribe_public(
        self,
        channel_id: str,
        user_id: int,
    ) -> tuple[ChannelMembershipTable, bool]:
        existing = await self.get_membership(channel_id, user_id)
        if existing is not None:
            return existing, False

        membership = ChannelMembershipTable(
            channel_id=channel_id,
            user_id=user_id,
            role="subscriber",
        )
        self.db.add(membership)
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            existing = await self.get_membership(channel_id, user_id)
            if existing is None:
                raise
            return existing, False

        await self.db.refresh(membership)
        return membership, True

    async def unsubscribe(
        self,
        channel_id: str,
        user_id: int,
    ) -> ChannelMembershipTable | None:
        membership = await self.get_membership(channel_id, user_id)
        if membership is None:
            return None
        if membership.role == "owner":
            raise ValueError("Channel owner cannot unsubscribe")

        await self.db.delete(membership)
        await self.db.commit()
        return membership

    async def add_private_member(
        self,
        channel_id: str,
        user_id: int,
    ) -> tuple[ChannelMembershipTable, bool]:
        return await self.subscribe_public(channel_id, user_id)

    async def get_post_by_client_id(
        self,
        channel_id: str,
        client_post_id: str,
    ) -> ChannelPostTable | None:
        result = await self.db.execute(
            select(ChannelPostTable).where(
                ChannelPostTable.channel_id == channel_id,
                ChannelPostTable.client_post_id == client_post_id,
            )
        )
        return result.scalars().first()

    async def create_post(
        self,
        channel_id: str,
        author_id: int,
        data: CreateChannelPostSchema,
    ) -> tuple[ChannelPostTable, bool]:
        if data.client_post_id:
            existing = await self.get_post_by_client_id(
                channel_id,
                data.client_post_id,
            )
            if existing is not None:
                return existing, False

        post = ChannelPostTable(
            channel_id=channel_id,
            author_id=author_id,
            body=data.body,
            image_data_url=data.image_data_url,
            client_post_id=data.client_post_id,
        )
        self.db.add(post)
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            if not data.client_post_id:
                raise
            existing = await self.get_post_by_client_id(
                channel_id,
                data.client_post_id,
            )
            if existing is None:
                raise
            return existing, False

        await self.db.refresh(post)
        return post, True

    async def get_post_image(self, channel_id: str, post_id: int) -> str | None:
        result = await self.db.execute(
            select(ChannelPostTable.image_data_url).where(
                ChannelPostTable.channel_id == channel_id,
                ChannelPostTable.id == post_id,
            )
        )
        return result.scalar_one_or_none()

    async def list_posts(
        self,
        channel_id: str,
        *,
        before_id: int | None,
        limit: int,
    ) -> list[ChannelPostTable]:
        stmt = select(ChannelPostTable).where(ChannelPostTable.channel_id == channel_id)
        if before_id is not None:
            stmt = stmt.where(ChannelPostTable.id < before_id)
        result = await self.db.execute(
            stmt.order_by(ChannelPostTable.id.desc()).limit(limit)
        )
        return list(reversed(result.scalars().all()))

    async def get_post(
        self,
        channel_id: str,
        post_id: int,
    ) -> ChannelPostTable | None:
        result = await self.db.execute(
            select(ChannelPostTable).where(
                ChannelPostTable.channel_id == channel_id,
                ChannelPostTable.id == post_id,
            )
        )
        return result.scalars().first()

    async def get_post_reaction_summaries(
        self,
        post_ids: list[int],
        user_id: int,
    ) -> dict[int, dict[str, int | str | None]]:
        summaries: dict[int, dict[str, int | str | None]] = {
            post_id: {"likes": 0, "dislikes": 0, "my_reaction": None}
            for post_id in post_ids
        }
        if not summaries:
            return summaries

        counts_result = await self.db.execute(
            select(
                ChannelPostReactionTable.post_id,
                ChannelPostReactionTable.reaction,
                func.count(ChannelPostReactionTable.id),
            )
            .where(ChannelPostReactionTable.post_id.in_(post_ids))
            .group_by(
                ChannelPostReactionTable.post_id,
                ChannelPostReactionTable.reaction,
            )
        )
        for post_id, reaction, count in counts_result.all():
            summaries[post_id]["likes" if reaction == "like" else "dislikes"] = count

        current_user_result = await self.db.execute(
            select(
                ChannelPostReactionTable.post_id,
                ChannelPostReactionTable.reaction,
            ).where(
                ChannelPostReactionTable.post_id.in_(post_ids),
                ChannelPostReactionTable.user_id == user_id,
            )
        )
        for post_id, reaction in current_user_result.all():
            summaries[post_id]["my_reaction"] = reaction
        return summaries

    async def toggle_post_reaction(
        self,
        post_id: int,
        user_id: int,
        reaction: str,
    ) -> dict[str, int | str | None]:
        # Serializing writes per post keeps the unique user/post reaction invariant
        # stable even when a user taps quickly from multiple browser tabs.
        await self.db.execute(
            select(ChannelPostTable.id)
            .where(ChannelPostTable.id == post_id)
            .with_for_update()
        )
        existing_result = await self.db.execute(
            select(ChannelPostReactionTable).where(
                ChannelPostReactionTable.post_id == post_id,
                ChannelPostReactionTable.user_id == user_id,
            )
        )
        existing = existing_result.scalars().first()
        if existing is None:
            self.db.add(
                ChannelPostReactionTable(
                    post_id=post_id,
                    user_id=user_id,
                    reaction=reaction,
                )
            )
        elif existing.reaction == reaction:
            await self.db.delete(existing)
        else:
            existing.reaction = reaction

        await self.db.commit()
        return (await self.get_post_reaction_summaries([post_id], user_id))[post_id]


class MessageRepository:
    """Класс для работы с сообщениями в Postgres"""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def save_message(self, data: MessageTable) -> MessageTable:
        self.db.add(data)
        await self.db.commit()
        await self.db.refresh(data)
        return data

    async def get_by_client_message_id(
        self,
        sender: str,
        client_message_id: str,
    ) -> MessageTable | None:
        stmt = select(MessageTable).where(
            MessageTable.sender == sender,
            MessageTable.client_message_id == client_message_id,
        )
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def save_message_idempotent(
        self,
        data: MessageTable,
    ) -> tuple[MessageTable, bool]:
        if not data.client_message_id:
            return await self.save_message(data), True

        existing = await self.get_by_client_message_id(
            data.sender,
            data.client_message_id,
        )
        if existing is not None:
            return existing, False

        self.db.add(data)
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            existing = await self.get_by_client_message_id(
                data.sender,
                data.client_message_id,
            )
            if existing is None:
                raise
            return existing, False

        await self.db.refresh(data)
        return data, True

    @staticmethod
    def _visible_messages_stmt(username: str, user_id: int):
        """Select messages visible to one user after local deletions and clears."""
        partner = aliased(UserTable)
        preference = aliased(ChatPreferenceTable)
        visibility = aliased(MessageVisibilityTable)
        partner_username = case(
            (MessageTable.sender == username, MessageTable.receiver),
            else_=MessageTable.sender,
        )
        stmt = (
            select(MessageTable)
            .join(partner, partner.username == partner_username)
            .outerjoin(
                preference,
                and_(
                    preference.user_id == user_id,
                    preference.partner_id == partner.id,
                ),
            )
            .outerjoin(
                visibility,
                and_(
                    visibility.user_id == user_id,
                    visibility.message_id == MessageTable.id,
                ),
            )
            .where(
                or_(MessageTable.sender == username, MessageTable.receiver == username),
                visibility.id.is_(None),
                or_(
                    preference.cleared_at.is_(None),
                    MessageTable.created_at > preference.cleared_at,
                ),
            )
        )
        return stmt, partner

    async def get_history(self, username: str, user_id: int) -> list[MessageTable]:
        stmt, _ = self._visible_messages_stmt(username, user_id)
        stmt = stmt.order_by(MessageTable.created_at.asc())
        result = await self.db.execute(stmt)
        return result.scalars().all()

    async def get_history_page(
        self,
        username: str,
        user_id: int,
        *,
        before_id: int | None,
        limit: int,
        unread_only: bool = False,
    ) -> list[MessageTable]:
        stmt, _ = self._visible_messages_stmt(username, user_id)
        if before_id is not None:
            stmt = stmt.where(MessageTable.id < before_id)
        if unread_only:
            stmt = stmt.where(
                MessageTable.receiver == username,
                MessageTable.status != "read",
            )
        stmt = stmt.order_by(MessageTable.id.desc()).limit(limit)
        result = await self.db.execute(stmt)
        return list(reversed(result.scalars().all()))

    async def get_unread_counts(self, username: str, user_id: int) -> dict[str, int]:
        stmt, _ = self._visible_messages_stmt(username, user_id)
        stmt = (
            stmt.with_only_columns(MessageTable.sender, func.count(MessageTable.id))
            .where(
                MessageTable.receiver == username,
                MessageTable.status != "read",
            )
            .group_by(MessageTable.sender)
        )
        result = await self.db.execute(stmt)
        return {sender: count for sender, count in result.all()}

    async def get_chat_partners(self, username: str, user_id: int) -> list[str]:
        stmt, partner = self._visible_messages_stmt(username, user_id)
        stmt = stmt.with_only_columns(partner.username.label("partner")).distinct()
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def hide_for_user(
        self,
        *,
        user_id: int,
        username: str,
        message_id: int,
    ) -> bool:
        message = await self.db.get(MessageTable, message_id)
        if message is None or username not in {message.sender, message.receiver}:
            return False

        existing_stmt = select(MessageVisibilityTable).where(
            MessageVisibilityTable.user_id == user_id,
            MessageVisibilityTable.message_id == message_id,
        )
        existing_result = await self.db.execute(existing_stmt)
        if existing_result.scalars().first() is None:
            self.db.add(MessageVisibilityTable(user_id=user_id, message_id=message_id))
            try:
                await self.db.commit()
            except IntegrityError:
                await self.db.rollback()
        return True

    async def clear_conversation_for_user(
        self,
        *,
        user_id: int,
        partner_id: int,
    ) -> ChatPreferenceTable:
        return await ChatPreferenceRepository(self.db).clear_for_user(
            user_id=user_id,
            partner_id=partner_id,
        )

    async def delete_conversation_for_both(
        self,
        first_username: str,
        second_username: str,
    ) -> None:
        conversation_filter = or_(
            and_(
                MessageTable.sender == first_username,
                MessageTable.receiver == second_username,
            ),
            and_(
                MessageTable.sender == second_username,
                MessageTable.receiver == first_username,
            ),
        )
        attachment_filter = or_(
            and_(
                EncryptedAttachmentTable.sender == first_username,
                EncryptedAttachmentTable.receiver == second_username,
            ),
            and_(
                EncryptedAttachmentTable.sender == second_username,
                EncryptedAttachmentTable.receiver == first_username,
            ),
        )
        await self.db.execute(delete(EncryptedAttachmentTable).where(attachment_filter))
        await self.db.execute(delete(MessageTable).where(conversation_filter))
        await self.db.commit()

    async def mark_as_read(self, sender: str, receiver: str) -> datetime:
        read_at = datetime.now(UTC).replace(tzinfo=None)
        stmt = (
            update(MessageTable)
            .where(
                MessageTable.sender == sender,
                MessageTable.receiver == receiver,
                MessageTable.status != "read",
            )
            .values(status="read", read_at=read_at)
        )
        await self.db.execute(stmt)
        await self.db.commit()
        return read_at

    async def mark_as_delivered(
        self, message_id: int, receiver: str
    ) -> MessageTable | None:
        message = await self.db.get(MessageTable, message_id)
        if message is None or message.receiver != receiver:
            return None

        if message.status == "sent":
            message.status = "delivered"
            message.delivered_at = datetime.now(UTC).replace(tzinfo=None)
            await self.db.commit()

        return message


class AttachmentRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_by_id(self, attachment_id: str) -> EncryptedAttachmentTable | None:
        return await self.db.get(EncryptedAttachmentTable, attachment_id)

    async def get_sender_usage(self, sender: str) -> int:
        stmt = select(
            func.coalesce(func.sum(EncryptedAttachmentTable.ciphertext_size), 0)
        ).where(EncryptedAttachmentTable.sender == sender)
        result = await self.db.execute(stmt)
        return int(result.scalar_one())

    async def lock_sender(self, sender: str) -> None:
        """Serialize attachment quota checks for one sender in PostgreSQL."""
        await self.db.execute(
            select(UserTable.id).where(UserTable.username == sender).with_for_update()
        )

    @staticmethod
    def _matches(
        existing: EncryptedAttachmentTable,
        candidate: EncryptedAttachmentTable,
    ) -> bool:
        return (
            existing.sender == candidate.sender
            and existing.receiver == candidate.receiver
            and existing.ciphertext_size == candidate.ciphertext_size
            and hmac.compare_digest(existing.ciphertext, candidate.ciphertext)
        )

    async def save_idempotent(
        self,
        data: EncryptedAttachmentTable,
    ) -> tuple[EncryptedAttachmentTable, bool]:
        existing = await self.get_by_id(data.id)
        if existing is not None:
            if not self._matches(existing, data):
                raise AttachmentConflictError
            return existing, False

        self.db.add(data)
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            existing = await self.get_by_id(data.id)
            if existing is None or not self._matches(existing, data):
                raise AttachmentConflictError from None
            return existing, False

        await self.db.refresh(data)
        return data, True

    async def delete(self, attachment: EncryptedAttachmentTable) -> None:
        await self.db.delete(attachment)
        await self.db.commit()


class ChatPreferenceRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def list_for_user(
        self,
        user_id: int,
    ) -> list[tuple[ChatPreferenceTable, str]]:
        stmt = (
            select(ChatPreferenceTable, UserTable.username)
            .join(UserTable, UserTable.id == ChatPreferenceTable.partner_id)
            .where(ChatPreferenceTable.user_id == user_id)
            .order_by(ChatPreferenceTable.updated_at.desc())
        )
        result = await self.db.execute(stmt)
        return list(result.all())

    async def get_for_pair(
        self,
        user_id: int,
        partner_id: int,
    ) -> ChatPreferenceTable | None:
        stmt = select(ChatPreferenceTable).where(
            ChatPreferenceTable.user_id == user_id,
            ChatPreferenceTable.partner_id == partner_id,
        )
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def upsert(
        self,
        *,
        user_id: int,
        partner_id: int,
        update_data: UpdateChatPreferenceSchema,
    ) -> ChatPreferenceTable:
        preference = await self.get_for_pair(user_id, partner_id)
        if preference is None:
            preference = ChatPreferenceTable(
                user_id=user_id,
                partner_id=partner_id,
            )
            self.db.add(preference)

        for field_name, value in update_data.model_dump(exclude_none=True).items():
            setattr(preference, field_name, value)

        await self.db.commit()
        await self.db.refresh(preference)
        return preference

    async def clear_for_user(
        self,
        *,
        user_id: int,
        partner_id: int,
    ) -> ChatPreferenceTable:
        preference = await self.get_for_pair(user_id, partner_id)
        if preference is None:
            preference = ChatPreferenceTable(
                user_id=user_id,
                partner_id=partner_id,
            )
            self.db.add(preference)

        preference.cleared_at = datetime.now(UTC).replace(tzinfo=None)
        preference.is_archived = False
        await self.db.commit()
        await self.db.refresh(preference)
        return preference


class SessionRepository:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def create_session(
        self,
        *,
        user_id: int,
        refresh_token_hash: str,
        expires_at: datetime,
        user_agent: str | None,
        ip_address: str | None,
    ) -> AuthSessionTable:
        session = AuthSessionTable(
            user_id=user_id,
            refresh_token_hash=refresh_token_hash,
            expires_at=expires_at,
            user_agent=user_agent,
            ip_address=ip_address,
        )
        self.db.add(session)
        await self.db.commit()
        await self.db.refresh(session)
        return session

    async def get_active_by_id(
        self,
        session_id: str,
        *,
        user_id: int | None = None,
    ) -> AuthSessionTable | None:
        now = datetime.now(UTC)
        stmt = select(AuthSessionTable).where(
            AuthSessionTable.id == session_id,
            AuthSessionTable.revoked_at.is_(None),
            AuthSessionTable.expires_at > now,
        )
        if user_id is not None:
            stmt = stmt.where(AuthSessionTable.user_id == user_id)
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def get_by_refresh_hash_for_update(
        self,
        refresh_token_hash: str,
    ) -> AuthSessionTable | None:
        stmt = (
            select(AuthSessionTable)
            .where(AuthSessionTable.refresh_token_hash == refresh_token_hash)
            .with_for_update()
        )
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def rotate_refresh_token(
        self,
        session: AuthSessionTable,
        refresh_token_hash: str,
    ) -> AuthSessionTable:
        session.refresh_token_hash = refresh_token_hash
        session.last_used_at = datetime.now(UTC)
        await self.db.commit()
        await self.db.refresh(session)
        return session

    async def revoke_session(self, session: AuthSessionTable) -> str:
        if session.revoked_at is None:
            session.revoked_at = datetime.now(UTC)
        await self.db.commit()
        return session.id

    async def revoke_by_refresh_hash(
        self,
        refresh_token_hash: str,
    ) -> str | None:
        session = await self.get_by_refresh_hash_for_update(refresh_token_hash)
        if session is None:
            return None
        return await self.revoke_session(session)

    async def revoke_by_id_for_user(
        self,
        session_id: str,
        user_id: int,
    ) -> str | None:
        stmt = (
            select(AuthSessionTable)
            .where(
                AuthSessionTable.id == session_id,
                AuthSessionTable.user_id == user_id,
            )
            .with_for_update()
        )
        result = await self.db.execute(stmt)
        session = result.scalars().first()
        if session is None:
            return None
        return await self.revoke_session(session)

    async def revoke_other_active_sessions(
        self,
        user_id: int,
        current_session_id: str,
    ) -> list[str]:
        now = datetime.now(UTC)
        stmt = (
            select(AuthSessionTable)
            .where(
                AuthSessionTable.user_id == user_id,
                AuthSessionTable.id != current_session_id,
                AuthSessionTable.revoked_at.is_(None),
                AuthSessionTable.expires_at > now,
            )
            .with_for_update()
        )
        result = await self.db.execute(stmt)
        sessions = list(result.scalars().all())

        for session in sessions:
            session.revoked_at = now

        if sessions:
            await self.db.commit()

        return [session.id for session in sessions]

    async def list_active(self, user_id: int) -> list[AuthSessionTable]:
        now = datetime.now(UTC)
        stmt = (
            select(AuthSessionTable)
            .where(
                AuthSessionTable.user_id == user_id,
                AuthSessionTable.revoked_at.is_(None),
                AuthSessionTable.expires_at > now,
            )
            .order_by(AuthSessionTable.last_used_at.desc())
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())
