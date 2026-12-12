import asyncio
import json
import logging
import time
from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from redis.exceptions import RedisError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db, redis_mgr
from app.dependencies import authenticate_access_token
from app.message_protocol import serialize_message, serialize_timestamp
from app.models import MessageTable
from app.repositories import MessageRepository, SessionRepository, UserRepository
from app.services import socket_manager

router = APIRouter(tags=["Websocket Router"])

logger = logging.getLogger(__name__)

WEBSOCKET_PROTOCOL = "voiden"
WEBSOCKET_AUTH_PREFIX = "voiden.auth."
CALL_SIGNAL_TYPES = {
    "call_offer",
    "call_answer",
    "call_ice_candidate",
    "call_end",
}
CALL_END_REASONS = {"busy", "cancelled", "ended", "rejected"}
CALL_MEDIA_TYPES = {"audio", "video"}
MAX_CALL_SDP_CHARS = 16_000
MAX_CALL_CANDIDATE_CHARS = 2_000
PRESENCE_HEARTBEAT_SECONDS = 30
PRESENCE_LEASE_SECONDS = 90


class MessageProtocolError(ValueError):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class CallSignalProtocolError(ValueError):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _parse_key_id(value: object, field_name: str) -> str:
    if not isinstance(value, str):
        raise MessageProtocolError(f"invalid-{field_name}")
    try:
        return str(UUID(value))
    except ValueError as error:
        raise MessageProtocolError(f"invalid-{field_name}") from error


def _parse_call_id(value: object) -> str:
    if not isinstance(value, str):
        raise CallSignalProtocolError("invalid-call-id")
    try:
        return str(UUID(value))
    except ValueError as error:
        raise CallSignalProtocolError("invalid-call-id") from error


def _parse_call_recipient(value: object, sender_username: str) -> str:
    if not isinstance(value, str):
        raise CallSignalProtocolError("invalid-call-recipient")
    recipient = value.strip().lower()
    if not recipient or len(recipient) > 255 or recipient == sender_username:
        raise CallSignalProtocolError("invalid-call-recipient")
    return recipient


def _parse_call_media(value: object) -> str:
    """Use audio for old clients while strictly validating a supplied media type."""
    if value is None:
        return "audio"
    if value not in CALL_MEDIA_TYPES:
        raise CallSignalProtocolError("invalid-call-media")
    return value


def _parse_session_description(value: object, expected_type: str) -> dict[str, str]:
    if not isinstance(value, dict):
        raise CallSignalProtocolError("invalid-session-description")
    sdp_type = value.get("type")
    sdp = value.get("sdp")
    if (
        sdp_type != expected_type
        or not isinstance(sdp, str)
        or not sdp.strip()
        or len(sdp) > MAX_CALL_SDP_CHARS
    ):
        raise CallSignalProtocolError("invalid-session-description")
    return {"type": sdp_type, "sdp": sdp}


def _parse_ice_candidate(value: object) -> dict[str, str | int | None]:
    if not isinstance(value, dict):
        raise CallSignalProtocolError("invalid-ice-candidate")

    candidate = value.get("candidate")
    sdp_mid = value.get("sdpMid")
    sdp_m_line_index = value.get("sdpMLineIndex")
    username_fragment = value.get("usernameFragment")
    if (
        not isinstance(candidate, str)
        or not candidate.strip()
        or len(candidate) > MAX_CALL_CANDIDATE_CHARS
        or (sdp_mid is not None and (not isinstance(sdp_mid, str) or len(sdp_mid) > 64))
        or type(sdp_m_line_index) is not int
        or not 0 <= sdp_m_line_index <= 32
        or (
            username_fragment is not None
            and (not isinstance(username_fragment, str) or len(username_fragment) > 128)
        )
    ):
        raise CallSignalProtocolError("invalid-ice-candidate")
    return {
        "candidate": candidate,
        "sdpMid": sdp_mid,
        "sdpMLineIndex": sdp_m_line_index,
        "usernameFragment": username_fragment,
    }


async def build_call_signal_packet(
    data: dict,
    sender_user,
    users: UserRepository,
) -> dict:
    signal_type = data.get("type")
    if signal_type not in CALL_SIGNAL_TYPES:
        raise CallSignalProtocolError("unsupported-call-signal")

    call_id = _parse_call_id(data.get("call_id"))
    recipient = _parse_call_recipient(data.get("to"), sender_user.username)
    recipient_user = await users.get_by_username(recipient)
    if recipient_user is None or not recipient_user.is_active:
        raise CallSignalProtocolError("call-recipient-not-available")

    packet = {
        "type": signal_type,
        "call_id": call_id,
        "from": sender_user.username,
        "to": recipient,
    }
    if signal_type == "call_offer":
        packet["sdp"] = _parse_session_description(data.get("sdp"), "offer")
        packet["media"] = _parse_call_media(data.get("media"))
    elif signal_type == "call_answer":
        packet["sdp"] = _parse_session_description(data.get("sdp"), "answer")
    elif signal_type == "call_ice_candidate":
        packet["candidate"] = _parse_ice_candidate(data.get("candidate"))
    else:
        reason = data.get("reason")
        if reason not in CALL_END_REASONS:
            raise CallSignalProtocolError("invalid-call-end-reason")
        packet["reason"] = reason
    return packet


async def resolve_message_key_metadata(
    data: dict,
    sender_user,
    users: UserRepository,
) -> tuple[int, str | None, str | None]:
    """Validate v2 identity-key references while retaining v1 compatibility."""
    protocol_version = data.get("version", 1)
    if type(protocol_version) is not int or protocol_version not in {1, 2}:
        raise MessageProtocolError("unsupported-message-version")

    has_key_metadata = "sender_key_id" in data or "recipient_key_id" in data
    if protocol_version == 1:
        if has_key_metadata:
            raise MessageProtocolError("v1-message-cannot-reference-keys")
        return 1, None, None

    sender_key_id = _parse_key_id(data.get("sender_key_id"), "sender-key-id")
    recipient_key_id = _parse_key_id(
        data.get("recipient_key_id"),
        "recipient-key-id",
    )
    recipient_username = data.get("to")
    if not isinstance(recipient_username, str) or not recipient_username:
        raise MessageProtocolError("invalid-recipient")

    sender_key = await users.get_active_e2ee_key(sender_user)
    if sender_key is None or sender_key.id != sender_key_id:
        raise MessageProtocolError("sender-key-is-not-active")

    recipient = await users.get_by_username(recipient_username)
    if recipient is None or not recipient.is_active:
        raise MessageProtocolError("recipient-not-available")

    recipient_key = await users.get_active_e2ee_key(recipient)
    if recipient_key is None or recipient_key.id != recipient_key_id:
        raise MessageProtocolError("recipient-key-is-not-active")

    return 2, sender_key_id, recipient_key_id


async def _send_message_rejection(
    websocket: WebSocket,
    client_id: str,
    code: str,
) -> None:
    try:
        await websocket.send_json(
            {
                "type": "message_rejected",
                "client_id": client_id,
                "code": code,
            }
        )
    except Exception:
        logger.warning("WebSocket message rejection notification failed")


async def _send_call_rejection(
    websocket: WebSocket,
    call_id: object,
    code: str,
) -> None:
    try:
        await websocket.send_json(
            {
                "type": "call_rejected",
                "call_id": call_id if isinstance(call_id, str) else None,
                "code": code,
            }
        )
    except Exception:
        logger.warning("WebSocket call rejection notification failed")


def get_websocket_credentials(websocket: WebSocket) -> tuple[str | None, str | None]:
    requested_protocols = websocket.headers.get("sec-websocket-protocol", "").split(",")
    for requested_protocol in requested_protocols:
        protocol = requested_protocol.strip()
        if protocol.startswith(WEBSOCKET_AUTH_PREFIX):
            return protocol.removeprefix(WEBSOCKET_AUTH_PREFIX), WEBSOCKET_PROTOCOL

    # Compatibility for clients deployed before the subprotocol transport.
    return websocket.query_params.get("token"), None


@router.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    db: AsyncSession = Depends(get_db),
):
    token, selected_protocol = get_websocket_credentials(websocket)
    context = await authenticate_access_token(token, db) if token else None

    if context is None:
        await websocket.close(code=1008)
        return

    username = context.user.username
    session_id = context.session.id if context.session else None
    connection_id = session_id or f"legacy-{uuid4()}"
    presence_lease_id = uuid4().hex
    access_token_expires_at = float(context.payload["exp"])

    await socket_manager.connect(
        username,
        connection_id,
        websocket,
        subprotocol=selected_protocol,
    )
    repo = MessageRepository(db)
    users = UserRepository(db)
    next_heartbeat = 0.0

    try:
        while True:
            seconds_until_expiry = access_token_expires_at - time.time()
            if seconds_until_expiry <= 0:
                await websocket.close(code=1008, reason="Access token expired")
                break
            now = time.monotonic()
            if now >= next_heartbeat:
                await redis_mgr.set_online(
                    username, presence_lease_id, PRESENCE_LEASE_SECONDS
                )
                next_heartbeat = now + PRESENCE_HEARTBEAT_SECONDS
            try:
                text_data = await asyncio.wait_for(
                    websocket.receive_text(),
                    timeout=min(seconds_until_expiry, next_heartbeat - now),
                )
            except TimeoutError:
                continue
            except (WebSocketDisconnect, RuntimeError):
                break

            try:
                if session_id and not await SessionRepository(db).get_active_by_id(
                    session_id,
                    user_id=context.user.id,
                ):
                    await websocket.close(code=1008, reason="Session revoked")
                    break

                logger.debug("WebSocket frame received bytes=%d", len(text_data))

                data = json.loads(text_data)
                logger.debug(
                    "WebSocket packet received type=%s",
                    data.get("type", "message"),
                )

                packet_type = data.get("type")
                if packet_type in CALL_SIGNAL_TYPES:
                    try:
                        call_packet = await build_call_signal_packet(
                            data,
                            context.user,
                            users,
                        )
                    except CallSignalProtocolError as error:
                        logger.warning(
                            "Rejected WebSocket call signal code=%s",
                            error.code,
                        )
                        await _send_call_rejection(
                            websocket,
                            data.get("call_id"),
                            error.code,
                        )
                        continue
                    await redis_mgr.publish_message("messenger_routing", call_packet)
                elif packet_type == "read_receipt":
                    sender_of_msg = data.get("sender")
                    read_at = await repo.mark_as_read(
                        sender=sender_of_msg,
                        receiver=username,
                    )
                    receipt_packet = {
                        "type": "read_receipt_update",
                        "reader": username,
                        "read_at": serialize_timestamp(read_at),
                        "to": sender_of_msg,
                    }
                    await redis_mgr.publish_message("messenger_routing", receipt_packet)
                elif packet_type == "delivery_receipt":
                    message_id = data.get("message_id")
                    if not isinstance(message_id, int):
                        logger.warning("Invalid WebSocket delivery receipt")
                        continue

                    delivered_message = await repo.mark_as_delivered(
                        message_id=message_id,
                        receiver=username,
                    )
                    if delivered_message is None:
                        logger.warning(
                            "WebSocket delivery receipt did not match a message"
                        )
                        continue

                    delivery_packet = {
                        "type": "delivery_receipt_update",
                        "message_id": delivered_message.id,
                        "client_id": data.get("client_id"),
                        "recipient": username,
                        "delivered_at": serialize_timestamp(
                            delivered_message.delivered_at
                        ),
                        "to": delivered_message.sender,
                    }
                    await redis_mgr.publish_message(
                        "messenger_routing", delivery_packet
                    )
                else:
                    raw_client_id = data.get("client_id", data.get("id"))
                    client_id = (
                        str(raw_client_id)
                        if raw_client_id is not None
                        else str(uuid4())
                    )
                    if not client_id or len(client_id) > 64:
                        logger.warning("Invalid WebSocket client message identifier")
                        continue
                    try:
                        (
                            protocol_version,
                            sender_key_id,
                            recipient_key_id,
                        ) = await resolve_message_key_metadata(
                            data,
                            context.user,
                            users,
                        )
                    except MessageProtocolError as error:
                        logger.warning(
                            "Rejected WebSocket message packet code=%s",
                            error.code,
                        )
                        await _send_message_rejection(
                            websocket,
                            client_id,
                            error.code,
                        )
                        continue
                    created_at = datetime.now(UTC).replace(tzinfo=None)
                    db_msg = MessageTable(
                        sender=username,
                        receiver=data.get("to"),
                        client_message_id=client_id,
                        ciphertext=data.get("ciphertext"),
                        iv=data.get("iv"),
                        protocol_version=protocol_version,
                        sender_key_id=sender_key_id,
                        recipient_key_id=recipient_key_id,
                        time_str=created_at.strftime("%H:%M"),
                        status="sent",
                        created_at=created_at,
                    )
                    db_msg, created = await repo.save_message_idempotent(db_msg)
                    packet = {
                        "type": "message",
                        **serialize_message(db_msg),
                    }
                    acknowledgement = {
                        "type": "message_ack",
                        "client_id": client_id,
                        "message_id": db_msg.id,
                        "status": "sent",
                        "created_at": serialize_timestamp(db_msg.created_at),
                        "duplicate": not created,
                        "version": db_msg.protocol_version,
                    }
                    if db_msg.protocol_version == 2:
                        acknowledgement["sender_key_id"] = db_msg.sender_key_id
                        acknowledgement["recipient_key_id"] = db_msg.recipient_key_id
                    try:
                        await websocket.send_json(acknowledgement)
                    except Exception:
                        logger.warning("WebSocket message acknowledgement failed")
                    await redis_mgr.publish_message("messenger_routing", packet)

            except json.JSONDecodeError:
                logger.warning("Invalid WebSocket JSON payload")
                continue
            except Exception:
                logger.exception("WebSocket request processing failed")
                continue

    except RedisError:
        logger.warning("WebSocket presence unavailable")
        await websocket.close(code=1011, reason="Presence temporarily unavailable")
    finally:
        socket_manager.disconnect(username, connection_id, websocket)
        try:
            await redis_mgr.set_offline(username, presence_lease_id)
        except RedisError:
            logger.warning("WebSocket presence lease will expire")
