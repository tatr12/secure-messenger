import asyncio
import base64
import hashlib
import inspect
import json
from datetime import datetime
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi import HTTPException, Response
from pydantic import ValidationError

from app.dependencies import get_current_auth, get_current_user
from app.e2ee_keys import get_public_key_fingerprint
from app.key_envelopes import (
    KEY_ENVELOPE_V2_IV_SENTINEL,
    KEY_ENVELOPE_V2_PREFIX,
    deserialize_key_envelope,
    serialize_key_envelope_v2,
)
from app.models import UserE2EEKeyTable, UserTable
from app.repositories import UserRepository
from app.routers import auth
from app.schemas import (
    KeyEnvelopeV2Schema,
    RegisterSchema,
    RotateE2EEKeySchema,
    UpdateKeyEnvelopeSchema,
)


def encoded(value: bytes) -> str:
    return base64.b64encode(value).decode("ascii")


def make_v2_envelope() -> KeyEnvelopeV2Schema:
    return KeyEnvelopeV2Schema(
        version=2,
        kdf={
            "name": "PBKDF2",
            "hash": "SHA-256",
            "iterations": 600_000,
            "salt": encoded(b"s" * 16),
        },
        cipher={
            "name": "AES-GCM",
            "iv": encoded(b"i" * 12),
            "ciphertext": encoded(b"c" * 64),
        },
    )


def test_public_profile_does_not_return_private_key_material(monkeypatch):
    user = SimpleNamespace(
        id=1,
        username="alice",
        display_name="Alice",
        bio="Available",
        avatar_url=None,
        public_key={"kty": "EC"},
        encrypted_private_key="must-not-leak",
        private_key_iv="must-not-leak",
    )

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def get_by_username(self, _username):
            return user

    async def check_online(_username):
        return True

    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)
    monkeypatch.setattr(auth.redis_mgr, "check_online", check_online)

    payload = asyncio.run(auth.get_user("alice", db=object()))

    assert payload["public_key"] == user.public_key
    assert "encrypted_private_key" not in payload
    assert "private_key_iv" not in payload


def test_active_e2ee_key_is_public_but_never_leaks_its_envelope(monkeypatch):
    user = SimpleNamespace(id=1, username="alice")
    active_key = SimpleNamespace(
        id="b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4",
        user_id=1,
        public_key={"kty": "EC", "crv": "P-256", "x": "x", "y": "y"},
        fingerprint="a" * 64,
        status="active",
        created_at=datetime(2026, 8, 13),
        retired_at=None,
        revoked_at=None,
        encrypted_private_key="must-not-leak",
        private_key_iv="must-not-leak",
    )

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def get_by_username(self, _username):
            return user

        async def get_active_e2ee_key(self, db_user):
            assert db_user is user
            return active_key

    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)
    response = Response()
    payload = asyncio.run(
        auth.get_active_e2ee_key("alice", response=response, db=object())
    )

    assert payload == {
        "key_id": active_key.id,
        "public_key": active_key.public_key,
        "fingerprint": active_key.fingerprint,
        "status": "active",
        "created_at": active_key.created_at,
        "retired_at": None,
        "revoked_at": None,
    }
    assert "encrypted_private_key" not in payload
    assert "private_key_iv" not in payload
    assert response.headers["Cache-Control"] == "no-store"

    route = next(
        route
        for route in auth.router.routes
        if route.path == "/user/{username}/e2ee-keys/active"
    )
    dependency_calls = {dependency.call for dependency in route.dependant.dependencies}
    assert get_current_user not in dependency_calls


def test_historical_e2ee_key_must_belong_to_the_requested_contact(monkeypatch):
    key_id = UUID("b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4")
    user = SimpleNamespace(id=1, username="alice")
    retired_key = SimpleNamespace(
        id=str(key_id),
        user_id=1,
        public_key={"kty": "EC", "crv": "P-256", "x": "old-x", "y": "old-y"},
        fingerprint="b" * 64,
        status="retired",
        created_at=datetime(2026, 7, 13),
        retired_at=datetime(2026, 8, 13),
        revoked_at=None,
        encrypted_private_key="must-not-leak",
        private_key_iv="must-not-leak",
    )
    calls = []

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def get_by_username(self, _username):
            return user

        async def get_e2ee_key_by_id(self, db_user, requested_key_id):
            calls.append((db_user, requested_key_id))
            return retired_key

    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)
    response = Response()
    payload = asyncio.run(
        auth.get_e2ee_key("alice", key_id, response=response, db=object())
    )

    assert calls == [(user, str(key_id))]
    assert payload["key_id"] == str(key_id)
    assert payload["status"] == "retired"
    assert "encrypted_private_key" not in payload
    assert "private_key_iv" not in payload
    assert response.headers["Cache-Control"] == "no-store"


def test_key_envelope_is_bound_to_authenticated_user():
    alice = SimpleNamespace(
        active_e2ee_key_id="b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4",
        public_key={"kid": "alice"},
        encrypted_private_key="alice-ciphertext",
        private_key_iv="alice-iv",
    )
    bob = SimpleNamespace(
        active_e2ee_key_id="7ccae564-2846-4f5b-b5c3-8fbe7a0f7b5d",
        public_key={"kid": "bob"},
        encrypted_private_key="bob-ciphertext",
        private_key_iv="bob-iv",
    )

    alice_response = Response()
    bob_response = Response()
    alice_payload = asyncio.run(
        auth.get_key_envelope(response=alice_response, current_user=alice)
    )
    bob_payload = asyncio.run(
        auth.get_key_envelope(response=bob_response, current_user=bob)
    )

    assert alice_payload["key_envelope"].version == 1
    assert alice_payload["key_envelope"].ciphertext == "alice-ciphertext"
    assert bob_payload["key_envelope"].ciphertext == "bob-ciphertext"
    assert alice_payload["key_id"] == alice.active_e2ee_key_id
    assert bob_payload["key_id"] == bob.active_e2ee_key_id
    assert alice_payload["status"] == "active"
    assert alice_payload["encrypted_private_key"] == "alice-ciphertext"
    assert alice_payload["private_key_iv"] == "alice-iv"
    assert "username" not in inspect.signature(auth.get_key_envelope).parameters
    assert alice_response.headers["Cache-Control"] == "no-store"

    route = next(
        route for route in auth.router.routes if route.path == "/me/key-envelope"
    )
    dependency_calls = {dependency.call for dependency in route.dependant.dependencies}
    assert get_current_user in dependency_calls


def test_historical_key_envelope_is_available_to_its_owner_only(monkeypatch):
    key_id = UUID("b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4")
    owner = SimpleNamespace(id=1, username="alice")
    historical_key = SimpleNamespace(
        id=str(key_id),
        user_id=1,
        public_key={"kid": "alice-retired"},
        encrypted_private_key="retired-ciphertext",
        private_key_iv="retired-iv",
        status="retired",
    )

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def get_e2ee_key_by_id(self, current_user, requested_key_id):
            assert current_user is owner
            assert requested_key_id == str(key_id)
            return historical_key

    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)
    response = Response()
    payload = asyncio.run(
        auth.get_owned_key_envelope(
            key_id,
            response=response,
            current_user=owner,
            db=object(),
        )
    )

    assert payload["key_id"] == str(key_id)
    assert payload["status"] == "retired"
    assert payload["public_key"] == historical_key.public_key
    assert payload["encrypted_private_key"] == "retired-ciphertext"
    assert payload["private_key_iv"] == "retired-iv"
    assert response.headers["Cache-Control"] == "no-store"

    route = next(
        route
        for route in auth.router.routes
        if route.path == "/me/e2ee-keys/{key_id}/key-envelope"
    )
    dependency_calls = {dependency.call for dependency in route.dependant.dependencies}
    assert get_current_user in dependency_calls


def test_owner_can_list_only_its_encrypted_key_envelopes(monkeypatch):
    owner = SimpleNamespace(id=1, username="alice")
    active_key = SimpleNamespace(
        id="b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4",
        public_key={"kid": "alice-current"},
        encrypted_private_key="active-ciphertext",
        private_key_iv="active-iv",
        status="active",
    )
    retired_key = SimpleNamespace(
        id="7ccae564-2846-4f5b-b5c3-8fbe7a0f7b5d",
        public_key={"kid": "alice-old"},
        encrypted_private_key="retired-ciphertext",
        private_key_iv="retired-iv",
        status="retired",
    )

    class FakeUserRepository:
        def __init__(self, _db):
            pass

        async def list_e2ee_keys(self, current_user):
            assert current_user is owner
            return [active_key, retired_key]

    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)
    response = Response()
    payload = asyncio.run(
        auth.list_owned_key_envelopes(
            response=response,
            current_user=owner,
            db=object(),
        )
    )

    assert [item["key_id"] for item in payload] == [active_key.id, retired_key.id]
    assert [item["status"] for item in payload] == ["active", "retired"]
    assert response.headers["Cache-Control"] == "no-store"

    route = next(
        route
        for route in auth.router.routes
        if route.path == "/me/e2ee-keys/key-envelopes"
    )
    dependency_calls = {dependency.call for dependency in route.dependant.dependencies}
    assert get_current_user in dependency_calls


def test_v2_envelope_round_trips_through_existing_database_fields():
    envelope = make_v2_envelope()

    encrypted_private_key, private_key_iv = serialize_key_envelope_v2(envelope)
    restored = deserialize_key_envelope(encrypted_private_key, private_key_iv)

    assert encrypted_private_key.startswith(KEY_ENVELOPE_V2_PREFIX)
    assert private_key_iv == KEY_ENVELOPE_V2_IV_SENTINEL
    assert restored == envelope

    user = SimpleNamespace(
        public_key={"kid": "alice"},
        encrypted_private_key=encrypted_private_key,
        private_key_iv=private_key_iv,
    )
    payload = asyncio.run(auth.get_key_envelope(response=Response(), current_user=user))
    assert payload["key_envelope"] == envelope
    assert "encrypted_private_key" not in payload
    assert "private_key_iv" not in payload


def test_registration_accepts_v2_or_complete_legacy_envelope():
    common = {
        "username": "alice",
        "display_name": "Alice",
        "email": "alice@example.com",
        "password": "valid-password",
        "public_key": {"kty": "EC"},
    }

    v2_registration = RegisterSchema(**common, key_envelope=make_v2_envelope())
    legacy_registration = RegisterSchema(
        **common,
        encrypted_private_key="legacy-ciphertext",
        private_key_iv="legacy-iv",
    )

    assert v2_registration.key_envelope.version == 2
    assert legacy_registration.encrypted_private_key == "legacy-ciphertext"

    with pytest.raises(ValidationError):
        RegisterSchema(**common, encrypted_private_key="incomplete")

    weak_envelope = make_v2_envelope().model_dump()
    weak_envelope["kdf"]["iterations"] = 10_000
    with pytest.raises(ValidationError):
        RegisterSchema(**common, key_envelope=weak_envelope)


def test_repository_stores_v2_in_the_active_key_registry(monkeypatch):
    registration = RegisterSchema(
        username="alice",
        display_name="Alice",
        email="alice@example.com",
        password="valid-password",
        public_key={
            "kty": "EC",
            "crv": "P-256",
            "x": "alice-public-x",
            "y": "alice-public-y",
        },
        key_envelope=make_v2_envelope(),
    )

    class FakeDatabase:
        def __init__(self):
            self.added = []

        def add(self, value):
            self.added.append(value)

        async def flush(self):
            value = self.added[-1]
            if isinstance(value, UserTable):
                value.id = 1
            elif isinstance(value, UserE2EEKeyTable):
                value.id = "key-1"

        async def commit(self):
            pass

        async def refresh(self, _user):
            pass

    database = FakeDatabase()
    monkeypatch.setattr("app.repositories.hash_password", lambda _password: "hash")

    user = asyncio.run(UserRepository(database).create_user(registration))
    active_key = database.added[1]

    assert database.added[0] is user
    assert isinstance(active_key, UserE2EEKeyTable)
    assert user.active_e2ee_key_id == "key-1"
    assert active_key.user_id == user.id
    assert active_key.public_key == user.public_key
    assert active_key.fingerprint == get_public_key_fingerprint(user.public_key)
    assert user.encrypted_private_key.startswith(KEY_ENVELOPE_V2_PREFIX)
    assert user.private_key_iv == KEY_ENVELOPE_V2_IV_SENTINEL


def test_active_key_registry_uses_the_frontend_fingerprint_contract():
    public_key = {
        "kty": "EC",
        "crv": "P-256",
        "x": "alice-public-x",
        "y": "alice-public-y",
    }
    canonical_key = json.dumps(
        {
            "crv": "P-256",
            "kty": "EC",
            "x": "alice-public-x",
            "y": "alice-public-y",
        },
        separators=(",", ":"),
    )

    assert (
        get_public_key_fingerprint(public_key)
        == hashlib.sha256(canonical_key.encode()).hexdigest()
    )
    assert get_public_key_fingerprint({"kty": "EC"}) is None


def test_key_envelope_migration_keeps_active_registry_in_sync():
    user = SimpleNamespace(
        id=1,
        active_e2ee_key_id="key-1",
        encrypted_private_key="legacy-ciphertext",
        private_key_iv="legacy-iv",
    )
    active_key = SimpleNamespace(
        id="key-1",
        user_id=1,
        encrypted_private_key="legacy-ciphertext",
        private_key_iv="legacy-iv",
    )

    class ScalarResult:
        def first(self):
            return active_key

    class Result:
        def scalars(self):
            return ScalarResult()

    class FakeDatabase:
        async def execute(self, _statement):
            return Result()

        async def commit(self):
            pass

        async def refresh(self, _user):
            pass

    envelope = make_v2_envelope()
    asyncio.run(UserRepository(FakeDatabase()).update_key_envelope(user, envelope))

    expected_ciphertext, expected_iv = serialize_key_envelope_v2(envelope)
    assert user.encrypted_private_key == expected_ciphertext
    assert user.private_key_iv == expected_iv
    assert active_key.encrypted_private_key == expected_ciphertext
    assert active_key.private_key_iv == expected_iv


def test_migration_requires_password_and_updates_only_current_user(monkeypatch):
    current_user = SimpleNamespace(
        username="alice",
        password_hash="password-hash",
        encrypted_private_key="legacy-ciphertext",
        private_key_iv="legacy-iv",
    )
    data = UpdateKeyEnvelopeSchema(
        password="valid-password",
        key_envelope=make_v2_envelope(),
    )

    monkeypatch.setattr(auth, "verify_password", lambda *_args: False)
    with pytest.raises(HTTPException) as error:
        asyncio.run(
            auth.update_key_envelope(
                data=data,
                response=Response(),
                current_user=current_user,
                db=object(),
            )
        )
    assert error.value.status_code == 403

    updated = {}

    class FakeUserRepository:
        def __init__(self, db):
            updated["db"] = db

        async def update_key_envelope(self, user, envelope):
            updated["user"] = user
            updated["envelope"] = envelope

    monkeypatch.setattr(auth, "verify_password", lambda *_args: True)
    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)
    response = Response()
    payload = asyncio.run(
        auth.update_key_envelope(
            data=data,
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert payload == {"status": "migrated", "version": 2}
    assert updated["user"] is current_user
    assert updated["envelope"] == data.key_envelope
    assert response.headers["Cache-Control"] == "no-store"

    route = next(
        route
        for route in auth.router.routes
        if route.path == "/me/key-envelope" and "PUT" in route.methods
    )
    dependency_calls = {dependency.call for dependency in route.dependant.dependencies}
    assert get_current_user in dependency_calls
    assert "username" not in inspect.signature(auth.update_key_envelope).parameters


def test_v2_envelope_cannot_be_overwritten(monkeypatch):
    current_user = SimpleNamespace(
        encrypted_private_key=f"{KEY_ENVELOPE_V2_PREFIX}stored",
    )
    data = UpdateKeyEnvelopeSchema(
        password="valid-password",
        key_envelope=make_v2_envelope(),
    )

    monkeypatch.setattr(
        auth,
        "verify_password",
        lambda *_args: pytest.fail("password must not be checked without a write"),
    )
    payload = asyncio.run(
        auth.update_key_envelope(
            data=data,
            response=Response(),
            current_user=current_user,
            db=object(),
        )
    )

    assert payload == {"status": "already_current", "version": 2}


def test_rotation_requires_password_and_returns_only_public_key_metadata(monkeypatch):
    current_user = SimpleNamespace(id=1, password_hash="password-hash")
    public_key = {
        "kty": "EC",
        "crv": "P-256",
        "x": "replacement-x",
        "y": "replacement-y",
    }
    data = RotateE2EEKeySchema(
        password="valid-password",
        public_key=public_key,
        key_envelope=make_v2_envelope(),
    )

    monkeypatch.setattr(auth, "verify_password", lambda *_args: False)
    with pytest.raises(HTTPException) as error:
        asyncio.run(
            auth.rotate_e2ee_key(
                data=data,
                response=Response(),
                current_user=current_user,
                db=object(),
            )
        )
    assert error.value.status_code == 403

    replacement_key = SimpleNamespace(
        id="b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4",
        public_key=public_key,
        fingerprint=get_public_key_fingerprint(public_key),
        status="active",
        created_at=datetime(2026, 8, 13),
        retired_at=None,
        revoked_at=None,
        encrypted_private_key="must-not-leak",
        private_key_iv="must-not-leak",
    )
    retired_key = SimpleNamespace(id="7ccae564-2846-4f5b-b5c3-8fbe7a0f7b5d")
    calls = {}

    class FakeUserRepository:
        def __init__(self, db):
            calls["db"] = db

        async def rotate_e2ee_key(self, user, next_public_key, envelope):
            calls["user"] = user
            calls["public_key"] = next_public_key
            calls["envelope"] = envelope
            return replacement_key, retired_key

    monkeypatch.setattr(auth, "verify_password", lambda *_args: True)
    monkeypatch.setattr(auth, "UserRepository", FakeUserRepository)
    response = Response()
    payload = asyncio.run(
        auth.rotate_e2ee_key(
            data=data,
            response=response,
            current_user=current_user,
            db=object(),
        )
    )

    assert calls["user"] is current_user
    assert calls["public_key"] == public_key
    assert calls["envelope"] == data.key_envelope
    assert payload["active_key"]["key_id"] == replacement_key.id
    assert payload["retired_key_id"] == retired_key.id
    assert "encrypted_private_key" not in payload["active_key"]
    assert "private_key_iv" not in payload["active_key"]
    assert response.headers["Cache-Control"] == "no-store"

    route = next(
        route
        for route in auth.router.routes
        if route.path == "/me/e2ee-keys/rotate" and "POST" in route.methods
    )
    dependency_calls = {dependency.call for dependency in route.dependant.dependencies}
    assert get_current_user in dependency_calls
    assert "username" not in inspect.signature(auth.rotate_e2ee_key).parameters


def test_rotation_schema_rejects_non_ecdh_public_keys():
    with pytest.raises(ValidationError):
        RotateE2EEKeySchema(
            password="valid-password",
            public_key={"kty": "RSA"},
            key_envelope=make_v2_envelope(),
        )


def test_rotation_retires_current_key_and_replaces_user_pointer(monkeypatch):
    old_public_key = {
        "kty": "EC",
        "crv": "P-256",
        "x": "old-x",
        "y": "old-y",
    }
    new_public_key = {
        "kty": "EC",
        "crv": "P-256",
        "x": "new-x",
        "y": "new-y",
    }
    user = SimpleNamespace(
        id=1,
        active_e2ee_key_id="7ccae564-2846-4f5b-b5c3-8fbe7a0f7b5d",
        public_key=old_public_key,
        encrypted_private_key="old-ciphertext",
        private_key_iv="old-iv",
    )
    active_key = SimpleNamespace(
        id=user.active_e2ee_key_id,
        user_id=user.id,
        fingerprint=get_public_key_fingerprint(old_public_key),
        status="active",
        retired_at=None,
    )

    class ScalarResult:
        def first(self):
            return user

    class Result:
        def scalars(self):
            return ScalarResult()

    class FakeDatabase:
        def __init__(self):
            self.added = []
            self.commit_calls = 0

        async def execute(self, _statement):
            return Result()

        def add(self, value):
            self.added.append(value)

        async def flush(self):
            self.added[-1].id = "b08a66f4-2b7a-49e9-a6b6-8a3a90bf9dc4"

        async def commit(self):
            self.commit_calls += 1

        async def refresh(self, _value):
            pass

    database = FakeDatabase()
    repository = UserRepository(database)

    async def get_active_key(locked_user):
        assert locked_user is user
        return active_key

    monkeypatch.setattr(repository, "get_active_e2ee_key", get_active_key)
    replacement_key, retired_key = asyncio.run(
        repository.rotate_e2ee_key(user, new_public_key, make_v2_envelope())
    )

    expected_ciphertext, expected_iv = serialize_key_envelope_v2(make_v2_envelope())
    assert retired_key is active_key
    assert active_key.status == "retired"
    assert active_key.retired_at is not None
    assert replacement_key.status == "active"
    assert replacement_key.user_id == user.id
    assert replacement_key.public_key == new_public_key
    assert replacement_key.fingerprint == get_public_key_fingerprint(new_public_key)
    assert user.active_e2ee_key_id == replacement_key.id
    assert user.public_key == new_public_key
    assert user.encrypted_private_key == expected_ciphertext
    assert user.private_key_iv == expected_iv
    assert database.commit_calls == 1


def test_rotation_rejects_reusing_the_active_public_key(monkeypatch):
    public_key = {"kty": "EC", "crv": "P-256", "x": "same-x", "y": "same-y"}
    user = SimpleNamespace(id=1)
    active_key = SimpleNamespace(
        fingerprint=get_public_key_fingerprint(public_key),
    )

    class ScalarResult:
        def first(self):
            return user

    class Result:
        def scalars(self):
            return ScalarResult()

    class FakeDatabase:
        async def execute(self, _statement):
            return Result()

    repository = UserRepository(FakeDatabase())

    async def get_active_key(_locked_user):
        return active_key

    monkeypatch.setattr(repository, "get_active_e2ee_key", get_active_key)
    with pytest.raises(ValueError, match="must differ"):
        asyncio.run(repository.rotate_e2ee_key(user, public_key, make_v2_envelope()))


def test_missing_bearer_token_returns_unauthorized():
    with pytest.raises(HTTPException) as error:
        asyncio.run(get_current_auth(credentials=None, db=None))

    assert error.value.status_code == 401
    assert error.value.headers == {"WWW-Authenticate": "Bearer"}
