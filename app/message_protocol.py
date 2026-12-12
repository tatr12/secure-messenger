from datetime import UTC, datetime

from app.models import MessageTable


def serialize_timestamp(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat()


def serialize_message(message: MessageTable) -> dict:
    protocol_version = getattr(message, "protocol_version", 1)
    payload = {
        "id": message.id,
        "client_id": message.client_message_id,
        "from": message.sender,
        "to": message.receiver,
        "ciphertext": message.ciphertext,
        "iv": message.iv,
        "version": protocol_version,
        "time": message.time_str,
        "status": message.status,
        "created_at": serialize_timestamp(message.created_at),
        "delivered_at": serialize_timestamp(message.delivered_at),
        "read_at": serialize_timestamp(message.read_at),
    }
    if protocol_version == 2:
        payload["sender_key_id"] = message.sender_key_id
        payload["recipient_key_id"] = message.recipient_key_id
    return payload
