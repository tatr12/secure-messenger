import base64
import asyncio
from types import SimpleNamespace

import pytest

from app.ice_servers import (
    build_ice_servers,
    create_turn_rest_credentials,
    parse_ice_urls,
)
from app.routers.auth import get_call_ice_servers


def test_ice_urls_accept_only_the_expected_protocols():
    assert parse_ice_urls(
        " stun:stun.voiden.example:3478,stuns:stun.voiden.example:5349 ",
        {"stun", "stuns"},
    ) == [
        "stun:stun.voiden.example:3478",
        "stuns:stun.voiden.example:5349",
    ]

    with pytest.raises(ValueError, match="invalid ICE server URL"):
        parse_ice_urls("https://turn.voiden.example", {"turn", "turns"})


def test_turn_credentials_are_time_limited_and_do_not_contain_the_secret():
    username, credential = create_turn_rest_credentials(
        "alice",
        "fixture-key",
        now=1_000,
        ttl_seconds=3600,
    )

    assert username == "4600:alice"
    assert credential != "fixture-key"
    assert base64.b64decode(credential)


def test_ice_server_payload_omits_turn_without_a_secret():
    servers = build_ice_servers(
        username="alice",
        stun_urls="stun:stun.voiden.example:3478",
        turn_urls="turn:turn.voiden.example:3478?transport=udp",
        turn_shared_secret="",
        turn_credential_ttl_seconds=3600,
        now=1_000,
    )

    assert servers == [{"urls": ["stun:stun.voiden.example:3478"]}]


def test_ice_server_payload_uses_short_lived_turn_credentials():
    servers = build_ice_servers(
        username="alice",
        stun_urls="",
        turn_urls="turns:turn.voiden.example:5349?transport=tcp",
        turn_shared_secret="fixture-key",
        turn_credential_ttl_seconds=3600,
        now=1_000,
    )

    assert servers[0]["urls"] == ["turns:turn.voiden.example:5349?transport=tcp"]
    assert servers[0]["username"] == "4600:alice"
    assert servers[0]["credential"] != "fixture-key"


def test_call_ice_endpoint_never_returns_the_turn_shared_secret(monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "WEBRTC_STUN_URLS", "")
    monkeypatch.setattr(settings, "WEBRTC_TURN_URLS", "turn:turn.voiden.example:3478")
    monkeypatch.setattr(settings, "TURN_SHARED_SECRET", "fixture-key")
    monkeypatch.setattr(settings, "TURN_CREDENTIAL_TTL_SECONDS", 3600)
    response = SimpleNamespace(headers={})

    payload = asyncio.run(
        get_call_ice_servers(
            response=response,
            current_user=SimpleNamespace(username="alice"),
        )
    )

    assert response.headers["Cache-Control"] == "no-store"
    assert "fixture-key" not in repr(payload)
    assert payload["ice_servers"][0]["username"].endswith(":alice")
