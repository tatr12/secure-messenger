import asyncio
from types import SimpleNamespace

import pytest

from app.config import as_sync_database_url, settings
from app.routers.websocket import (
    CallSignalProtocolError,
    build_call_signal_packet,
    get_websocket_credentials,
)
from app.services import build_verification_url


def make_websocket(protocols: str = "", query_token: str | None = None):
    return SimpleNamespace(
        headers={"sec-websocket-protocol": protocols},
        query_params={"token": query_token} if query_token else {},
    )


def test_websocket_token_prefers_subprotocol_over_query_string():
    websocket = make_websocket(
        protocols="voiden, voiden.auth.header-token",
        query_token="legacy-query-token",
    )

    token, selected_protocol = get_websocket_credentials(websocket)

    assert token == "header-token"
    assert selected_protocol == "voiden"


def test_websocket_query_token_remains_compatible_for_existing_clients():
    token, selected_protocol = get_websocket_credentials(
        make_websocket(query_token="legacy-query-token")
    )

    assert token == "legacy-query-token"
    assert selected_protocol is None


def test_transport_configuration_uses_explicit_origins_and_public_url(monkeypatch):
    monkeypatch.setattr(
        settings,
        "CORS_ORIGINS",
        " https://voiden.example, https://admin.voiden.example ",
    )
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://voiden.example/")

    assert settings.cors_origins == [
        "https://voiden.example",
        "https://admin.voiden.example",
    ]
    assert build_verification_url("token with spaces") == (
        "https://voiden.example/verify?token=token+with+spaces"
    )


def test_alembic_sync_url_preserves_the_configured_database_host():
    assert (
        as_sync_database_url(
            "postgresql+asyncpg://user:password@postgres:5432/messenger"
        )
        == "postgresql+psycopg://user:password@postgres:5432/messenger"
    )


def test_call_signalling_is_authenticated_and_rebuilds_the_routing_packet():
    class FakeUsers:
        async def get_by_username(self, username):
            return SimpleNamespace(username=username, is_active=username == "bob")

    packet = asyncio.run(
        build_call_signal_packet(
            {
                "type": "call_offer",
                "call_id": "12345678-1234-4234-9234-123456789abc",
                "to": "Bob",
                "from": "mallory",
                "sdp": {
                    "type": "offer",
                    "sdp": "v=0\r\no=- 1 1 IN IP4 127.0.0.1",
                    "unexpected": "ignored",
                },
                "media": "video",
            },
            SimpleNamespace(username="alice"),
            FakeUsers(),
        )
    )

    assert packet == {
        "type": "call_offer",
        "call_id": "12345678-1234-4234-9234-123456789abc",
        "from": "alice",
        "to": "bob",
        "sdp": {
            "type": "offer",
            "sdp": "v=0\r\no=- 1 1 IN IP4 127.0.0.1",
        },
        "media": "video",
    }


def test_call_signalling_rejects_invalid_recipients_and_candidates():
    class FakeUsers:
        async def get_by_username(self, _username):
            return SimpleNamespace(username="bob", is_active=True)

    async def invalid_recipient():
        await build_call_signal_packet(
            {
                "type": "call_ice_candidate",
                "call_id": "12345678-1234-4234-9234-123456789abc",
                "to": "alice",
                "candidate": {
                    "candidate": "candidate:1 1 UDP 1 127.0.0.1 10000 typ host",
                    "sdpMid": "0",
                    "sdpMLineIndex": True,
                },
            },
            SimpleNamespace(username="alice"),
            FakeUsers(),
        )

    with pytest.raises(CallSignalProtocolError, match="invalid-call-recipient"):
        asyncio.run(invalid_recipient())

    async def invalid_candidate():
        await build_call_signal_packet(
            {
                "type": "call_ice_candidate",
                "call_id": "12345678-1234-4234-9234-123456789abc",
                "to": "bob",
                "candidate": {
                    "candidate": "candidate:1 1 UDP 1 127.0.0.1 10000 typ host",
                    "sdpMid": "0",
                    "sdpMLineIndex": True,
                },
            },
            SimpleNamespace(username="alice"),
            FakeUsers(),
        )

    with pytest.raises(CallSignalProtocolError, match="invalid-ice-candidate"):
        asyncio.run(invalid_candidate())


def test_call_signalling_rejects_unknown_media_type():
    class FakeUsers:
        async def get_by_username(self, _username):
            return SimpleNamespace(username="bob", is_active=True)

    async def invalid_media():
        await build_call_signal_packet(
            {
                "type": "call_offer",
                "call_id": "12345678-1234-4234-9234-123456789abc",
                "to": "bob",
                "sdp": {"type": "offer", "sdp": "v=0"},
                "media": "screen",
            },
            SimpleNamespace(username="alice"),
            FakeUsers(),
        )

    with pytest.raises(CallSignalProtocolError, match="invalid-call-media"):
        asyncio.run(invalid_media())
