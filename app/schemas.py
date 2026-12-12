import base64
import binascii
import re
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from app.e2ee_keys import get_public_key_fingerprint

CHANNEL_SLUG_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9_]{1,62}[a-z0-9])?$")


class KeyEnvelopeKdfV2Schema(BaseModel):
    name: Literal["PBKDF2"]
    hash: Literal["SHA-256"]
    iterations: int = Field(ge=600_000, le=2_000_000)
    salt: str

    @field_validator("salt")
    @classmethod
    def validate_salt(cls, value: str) -> str:
        decoded = _decode_base64(value, "salt")
        if not 16 <= len(decoded) <= 64:
            raise ValueError("salt must contain between 16 and 64 bytes")
        return value


class KeyEnvelopeCipherV2Schema(BaseModel):
    name: Literal["AES-GCM"]
    iv: str
    ciphertext: str

    @field_validator("iv")
    @classmethod
    def validate_iv(cls, value: str) -> str:
        if len(_decode_base64(value, "iv")) != 12:
            raise ValueError("AES-GCM IV must contain 12 bytes")
        return value

    @field_validator("ciphertext")
    @classmethod
    def validate_ciphertext(cls, value: str) -> str:
        if len(_decode_base64(value, "ciphertext")) < 32:
            raise ValueError("ciphertext is too short")
        return value


class LegacyKeyEnvelopeSchema(BaseModel):
    version: Literal[1] = 1
    ciphertext: str
    iv: str


class KeyEnvelopeV2Schema(BaseModel):
    version: Literal[2]
    kdf: KeyEnvelopeKdfV2Schema
    cipher: KeyEnvelopeCipherV2Schema


KeyEnvelopePayloadSchema = Annotated[
    LegacyKeyEnvelopeSchema | KeyEnvelopeV2Schema,
    Field(discriminator="version"),
]


def _decode_base64(value: str, field_name: str) -> bytes:
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValueError(f"{field_name} must be valid Base64") from error


class RegisterSchema(BaseModel):
    username: str
    display_name: str
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    bio: str = Field(default="В сети СМЕРТЬ В НИЩЕТЕ", max_length=255)
    public_key: dict
    key_envelope: KeyEnvelopeV2Schema | None = None
    encrypted_private_key: str | None = None
    private_key_iv: str | None = None

    @model_validator(mode="after")
    def validate_key_envelope(self):
        has_legacy_envelope = bool(self.encrypted_private_key and self.private_key_iv)
        has_partial_legacy_envelope = bool(
            self.encrypted_private_key or self.private_key_iv
        )

        if self.key_envelope and has_partial_legacy_envelope:
            raise ValueError("provide either key_envelope or legacy key fields")
        if not self.key_envelope and not has_legacy_envelope:
            raise ValueError("a complete key envelope is required")
        return self


class UpdateProfileSchema(BaseModel):
    display_name: str = Field(min_length=1, max_length=80)
    bio: str = Field(..., max_length=255)

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value: str) -> str:
        clean_value = value.strip()
        if not clean_value:
            raise ValueError("display_name must not be blank")
        return clean_value


class UpdateAvatarSchema(BaseModel):
    """A small public raster avatar stored without external URL fetching."""

    avatar_data_url: str = Field(min_length=32, max_length=750_000)

    @field_validator("avatar_data_url")
    @classmethod
    def validate_avatar_data_url(cls, value: str) -> str:
        prefix, separator, payload = value.partition(",")
        media_type = prefix.removeprefix("data:").removesuffix(";base64")
        if (
            not separator
            or prefix != f"data:{media_type};base64"
            or media_type not in {"image/jpeg", "image/png", "image/webp"}
        ):
            raise ValueError("avatar must be a JPEG, PNG, or WebP data URL")

        image = _decode_base64(payload, "avatar_data_url")
        if not 16 <= len(image) <= 512 * 1024:
            raise ValueError("avatar must contain between 16 bytes and 512 KB")
        if media_type == "image/jpeg" and not image.startswith(b"\xff\xd8\xff"):
            raise ValueError("avatar JPEG signature is invalid")
        if media_type == "image/png" and not image.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("avatar PNG signature is invalid")
        if media_type == "image/webp" and not (
            image.startswith(b"RIFF") and image[8:12] == b"WEBP"
        ):
            raise ValueError("avatar WebP signature is invalid")
        return value


class PublicUserSchema(BaseModel):
    id: int
    username: str
    display_name: str
    bio: str
    avatar_url: str | None
    public_key: dict
    is_online: bool


class PublicE2EEKeySchema(BaseModel):
    key_id: str
    public_key: dict
    fingerprint: str | None
    status: Literal["active", "retired", "revoked"]
    created_at: datetime
    retired_at: datetime | None
    revoked_at: datetime | None


class KeyEnvelopeResponseSchema(BaseModel):
    key_id: str | None = None
    status: Literal["active", "retired", "revoked"] | None = None
    public_key: dict
    key_envelope: KeyEnvelopePayloadSchema
    encrypted_private_key: str | None = None
    private_key_iv: str | None = None


class UpdateKeyEnvelopeSchema(BaseModel):
    password: str = Field(min_length=8, max_length=128)
    key_envelope: KeyEnvelopeV2Schema


class RotateE2EEKeySchema(BaseModel):
    password: str = Field(min_length=8, max_length=128)
    public_key: dict
    key_envelope: KeyEnvelopeV2Schema

    @field_validator("public_key")
    @classmethod
    def validate_public_key(cls, value: dict) -> dict:
        if get_public_key_fingerprint(value) is None:
            raise ValueError("public_key must be an ECDH P-256 JWK")
        return value


class E2EEKeyRotationResponseSchema(BaseModel):
    active_key: PublicE2EEKeySchema
    retired_key_id: str


class SessionResponseSchema(BaseModel):
    id: str
    current: bool
    user_agent: str | None
    ip_address: str | None
    created_at: datetime
    last_used_at: datetime
    expires_at: datetime


class UpdateChatPreferenceSchema(BaseModel):
    is_pinned: bool | None = None
    is_muted: bool | None = None
    is_archived: bool | None = None

    @model_validator(mode="after")
    def validate_update(self):
        if all(
            getattr(self, field_name) is None
            for field_name in ("is_pinned", "is_muted", "is_archived")
        ):
            raise ValueError("at least one chat preference is required")
        return self


class ChatPreferenceResponseSchema(BaseModel):
    partner: str
    is_pinned: bool
    is_muted: bool
    is_archived: bool
    cleared_at: datetime | None
    updated_at: datetime


class ContactResponseSchema(BaseModel):
    username: str
    display_name: str
    bio: str
    avatar_url: str | None
    is_online: bool
    added_at: datetime


class CreateChannelSchema(BaseModel):
    slug: str = Field(min_length=3, max_length=64)
    title: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=2_000)
    visibility: Literal["public", "private"] = "public"

    @field_validator("slug")
    @classmethod
    def validate_slug(cls, value: str) -> str:
        clean_value = value.strip().lower()
        if not CHANNEL_SLUG_PATTERN.fullmatch(clean_value):
            raise ValueError(
                "slug must use lowercase letters, numbers, and underscores"
            )
        return clean_value

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        clean_value = value.strip()
        if not clean_value:
            raise ValueError("title must not be blank")
        return clean_value

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str) -> str:
        return value.strip()


class CreateChannelPostSchema(BaseModel):
    body: str = Field(default="", max_length=4_096)
    image_data_url: str | None = Field(default=None, max_length=700_000)
    client_post_id: str | None = Field(default=None, min_length=1, max_length=64)

    @model_validator(mode="after")
    def validate_content(self):
        self.body = self.body.strip()
        if self.image_data_url is not None:
            UpdateAvatarSchema(avatar_data_url=self.image_data_url)
        if not self.body and self.image_data_url is None:
            raise ValueError("publication needs text or an image")
        return self


class UpdateChannelPostReactionSchema(BaseModel):
    reaction: Literal["like", "dislike"]


class ChannelOwnerSchema(BaseModel):
    username: str
    display_name: str
    avatar_url: str | None


class ChannelResponseSchema(BaseModel):
    id: str
    slug: str
    title: str
    description: str
    visibility: Literal["public", "private"]
    owner: ChannelOwnerSchema
    subscriber_count: int
    is_subscribed: bool
    role: Literal["owner", "admin", "subscriber"] | None
    created_at: datetime
    updated_at: datetime


class ChannelMembershipResponseSchema(BaseModel):
    username: str
    display_name: str
    avatar_url: str | None
    role: Literal["owner", "admin", "subscriber"]
    joined_at: datetime


class ChannelPostChannelSchema(BaseModel):
    slug: str
    title: str


class ChannelPostResponseSchema(BaseModel):
    id: int
    body: str
    has_image: bool = False
    channel: ChannelPostChannelSchema
    likes: int
    dislikes: int
    my_reaction: Literal["like", "dislike"] | None
    created_at: datetime


class ChannelPostReactionResponseSchema(BaseModel):
    likes: int
    dislikes: int
    my_reaction: Literal["like", "dislike"] | None
