import logging
from datetime import UTC, datetime
from uuid import UUID

from aiosmtplib.errors import SMTPException
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials
from redis.exceptions import RedisError
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db, redis_mgr
from app.dependencies import AuthContext, get_current_auth, get_current_user, security
from app.jwt import access_token_expires_in, create_access_token, decode_access_token
from app.ice_servers import build_ice_servers
from app.key_envelopes import deserialize_key_envelope, is_key_envelope_v2
from app.message_protocol import serialize_message
from app.rate_limits import enforce_auth_rate_limit
from app.repositories import MessageRepository, SessionRepository, UserRepository
from app.schemas import (
    E2EEKeyRotationResponseSchema,
    KeyEnvelopeResponseSchema,
    PublicE2EEKeySchema,
    PublicUserSchema,
    RegisterSchema,
    RotateE2EEKeySchema,
    SessionResponseSchema,
    UpdateKeyEnvelopeSchema,
    UpdateAvatarSchema,
    UpdateProfileSchema,
)
from app.security import verify_password
from app.services import (
    generate_verification_token,
    send_verification_email,
    store_verification_token,
    verify_token,
)
from app.session_tokens import (
    clear_refresh_cookie,
    generate_refresh_token,
    hash_refresh_token,
    refresh_token_expires_at,
    set_refresh_cookie,
)

router = APIRouter(tags=["Auth & Profile"])
logger = logging.getLogger(__name__)


def _client_metadata(request: Request) -> tuple[str | None, str | None]:
    user_agent = request.headers.get("user-agent")
    if user_agent:
        user_agent = user_agent[:512]
    ip_address = request.client.host[:45] if request.client else None
    return user_agent, ip_address


def _token_response(user, session_id: str) -> dict:
    access_token = create_access_token(
        {
            "sub": user.username,
            "user_id": user.id,
            "sid": session_id,
        }
    )
    return {
        "access_token": access_token,
        "token_type": "Bearer",
        "expires_in": access_token_expires_in(),
        "user": {
            "id": user.id,
            "username": user.username,
            "display_name": user.display_name,
            "email": user.email,
            "bio": user.bio,
            "avatar_url": user.avatar_url,
            "is_verified": user.is_verified,
        },
    }


async def _publish_session_revocation(session_id: str | None) -> None:
    if not session_id:
        return
    try:
        await redis_mgr.publish_message(
            "messenger_routing",
            {"type": "session_revoked", "session_id": session_id},
        )
    except Exception:
        logger.warning("Failed to publish session revocation", exc_info=True)


def _invalid_session_response(detail: str) -> JSONResponse:
    response = JSONResponse(status_code=401, content={"detail": detail})
    response.headers["Cache-Control"] = "no-store"
    clear_refresh_cookie(response)
    return response


def _public_e2ee_key_payload(key) -> dict:
    """Serialize only metadata that another VØIDEN client may need."""
    return {
        "key_id": key.id,
        "public_key": key.public_key,
        "fingerprint": key.fingerprint,
        "status": key.status,
        "created_at": key.created_at,
        "retired_at": key.retired_at,
        "revoked_at": key.revoked_at,
    }


def _key_envelope_payload(
    *,
    key_id: str | None,
    status: str | None,
    public_key: dict,
    encrypted_private_key: str,
    private_key_iv: str,
) -> dict:
    key_envelope = deserialize_key_envelope(
        encrypted_private_key,
        private_key_iv,
    )
    payload = {
        "key_id": key_id,
        "status": status,
        "public_key": public_key,
        "key_envelope": key_envelope,
    }
    if key_envelope.version == 1:
        payload["encrypted_private_key"] = key_envelope.ciphertext
        payload["private_key_iv"] = key_envelope.iv
    return payload


@router.post("/register")
async def register(
    data: RegisterSchema,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    await enforce_auth_rate_limit(
        request,
        "register",
        limit=settings.AUTH_REGISTER_RATE_LIMIT,
        window_seconds=settings.AUTH_REGISTER_RATE_WINDOW_SECONDS,
    )
    repo = UserRepository(db)
    status_code = 201
    try:
        user = await repo.get_by_username(data.username)
        if user is not None:
            # Retry a pending registration without changing its password or E2EE keys.
            if (
                user.is_verified
                or not user.is_active
                or user.email != data.email
                or not verify_password(data.password, user.password_hash)
            ):
                return JSONResponse(
                    status_code=400, content={"detail": "Username already taken"}
                )
            status_code = 200
        elif await repo.get_by_email(data.email):
            return JSONResponse(
                status_code=400, content={"detail": "Email already registered"}
            )
        else:
            user = await repo.create_user(data)
    except IntegrityError as error:
        await db.rollback()
        if getattr(error.orig, "sqlstate", None) == "23505":
            return JSONResponse(
                status_code=400, content={"detail": "Username or email already taken"}
            )
        logger.error("Registration integrity check failed")
        return JSONResponse(status_code=500, content={"detail": "Registration failed"})
    except SQLAlchemyError as error:
        logger.error("Registration database operation failed: %s", type(error).__name__)
        return JSONResponse(status_code=500, content={"detail": "Registration failed"})

    token = generate_verification_token()
    try:
        await store_verification_token(token, user.username, user.email, user.id)
        await send_verification_email(user.email, token)
    except (RedisError, SMTPException, OSError) as error:
        logger.warning("Verification email unavailable: %s", type(error).__name__)
        return JSONResponse(
            status_code=503,
            content={
                "detail": "Verification email unavailable. Retry with the same registration details."
            },
        )

    return JSONResponse(
        status_code=status_code,
        content={
            "status": "success",
            "message": "Check your email for the verification link.",
        },
    )


@router.get("/verify")
async def verify_email(
    request: Request,
    response: Response,
    token: str = Query(..., description="Verification token"),
    db: AsyncSession = Depends(get_db),
):
    await enforce_auth_rate_limit(
        request,
        "verify",
        limit=settings.AUTH_VERIFY_RATE_LIMIT,
        window_seconds=settings.AUTH_VERIFY_RATE_WINDOW_SECONDS,
    )
    no_store = {"Cache-Control": "no-store"}
    response.headers.update(no_store)
    try:
        user_data = await verify_token(token)
    except RedisError:
        raise HTTPException(
            status_code=503,
            detail="Verification service is temporarily unavailable",
            headers=no_store,
        ) from None
    if not user_data:
        return JSONResponse(
            status_code=400,
            content={"error": "Invalid or expired verification token"},
            headers=no_store,
        )

    try:
        repo = UserRepository(db)
        user = await repo.get_by_username(user_data["username"])
        if (
            user is None
            or not user.is_active
            or user.email != user_data["email"]
            or ("user_id" in user_data and user_data["user_id"] != user.id)
        ):
            return JSONResponse(
                status_code=400,
                content={"error": "Invalid or expired verification token"},
                headers=no_store,
            )
        if not user.is_verified:
            await repo.verify_user(user)
        return {"status": "success", "message": "Email verified successfully"}
    except SQLAlchemyError as error:
        logger.error(
            "Email verification database operation failed: %s", type(error).__name__
        )
        return JSONResponse(
            status_code=503,
            content={
                "error": "Verification is temporarily unavailable. Retry the same link."
            },
            headers=no_store,
        )


@router.post("/login")
async def login(
    data: dict,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    await enforce_auth_rate_limit(
        request,
        "login",
        limit=settings.AUTH_LOGIN_RATE_LIMIT,
        window_seconds=settings.AUTH_LOGIN_RATE_WINDOW_SECONDS,
    )
    username = data.get("username")
    password = data.get("password")

    if not username or not password:
        return JSONResponse(
            status_code=400, content={"error": "Username and password required"}
        )

    repo = UserRepository(db)
    user = await repo.get_by_username(username)

    if not user:
        return JSONResponse(status_code=401, content={"error": "Invalid credentials"})

    # Check if user is verified
    if not user.is_verified:
        return JSONResponse(
            status_code=403,
            content={"error": "Email not verified. Please check your inbox."},
        )

    if not user.password_hash or not verify_password(password, user.password_hash):
        return JSONResponse(status_code=401, content={"error": "Invalid credentials"})

    session_repo = SessionRepository(db)
    existing_refresh_token = request.cookies.get(settings.SESSION_COOKIE_NAME)
    if existing_refresh_token:
        revoked_session_id = await session_repo.revoke_by_refresh_hash(
            hash_refresh_token(existing_refresh_token)
        )
        await _publish_session_revocation(revoked_session_id)

    refresh_token = generate_refresh_token()
    expires_at = refresh_token_expires_at()
    user_agent, ip_address = _client_metadata(request)
    session = await session_repo.create_session(
        user_id=user.id,
        refresh_token_hash=hash_refresh_token(refresh_token),
        expires_at=expires_at,
        user_agent=user_agent,
        ip_address=ip_address,
    )
    set_refresh_cookie(response, refresh_token, expires_at=expires_at)
    response.headers["Cache-Control"] = "no-store"

    return _token_response(user, session.id)


@router.post("/session/refresh")
async def refresh_session(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    await enforce_auth_rate_limit(
        request,
        "refresh",
        limit=settings.AUTH_REFRESH_RATE_LIMIT,
        window_seconds=settings.AUTH_REFRESH_RATE_WINDOW_SECONDS,
    )
    refresh_token = request.cookies.get(settings.SESSION_COOKIE_NAME)
    if not refresh_token:
        return _invalid_session_response("Refresh session required")

    session_repo = SessionRepository(db)
    session = await session_repo.get_by_refresh_hash_for_update(
        hash_refresh_token(refresh_token)
    )
    now = datetime.now(UTC)
    if session is None or session.revoked_at is not None or session.expires_at <= now:
        if session is not None:
            await session_repo.revoke_session(session)
            await _publish_session_revocation(session.id)
        return _invalid_session_response("Invalid or expired session")

    user = await UserRepository(db).get_by_id(session.user_id)
    if user is None or not user.is_active:
        await session_repo.revoke_session(session)
        await _publish_session_revocation(session.id)
        return _invalid_session_response("Session user is unavailable")

    rotated_refresh_token = generate_refresh_token()
    await session_repo.rotate_refresh_token(
        session,
        hash_refresh_token(rotated_refresh_token),
    )
    set_refresh_cookie(
        response,
        rotated_refresh_token,
        expires_at=session.expires_at,
    )
    return _token_response(user, session.id)


@router.post("/session/logout", status_code=204)
async def logout_session(
    request: Request,
    response: Response,
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    db: AsyncSession = Depends(get_db),
):
    session_repo = SessionRepository(db)
    revoked_session_ids: set[str] = set()

    refresh_token = request.cookies.get(settings.SESSION_COOKIE_NAME)
    if refresh_token:
        revoked_session_id = await session_repo.revoke_by_refresh_hash(
            hash_refresh_token(refresh_token)
        )
        if revoked_session_id:
            revoked_session_ids.add(revoked_session_id)

    if credentials is not None:
        payload = decode_access_token(credentials.credentials)
        if payload and payload.get("sid") and payload.get("user_id"):
            revoked_session_id = await session_repo.revoke_by_id_for_user(
                payload["sid"],
                payload["user_id"],
            )
            if revoked_session_id:
                revoked_session_ids.add(revoked_session_id)

    clear_refresh_cookie(response)
    for session_id in revoked_session_ids:
        await _publish_session_revocation(session_id)
    response.status_code = 204


@router.get("/sessions", response_model=list[SessionResponseSchema])
async def list_sessions(
    current_auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
):
    sessions = await SessionRepository(db).list_active(current_auth.user.id)
    current_session_id = current_auth.session.id if current_auth.session else None
    return [
        {
            "id": session.id,
            "current": session.id == current_session_id,
            "user_agent": session.user_agent,
            "ip_address": session.ip_address,
            "created_at": session.created_at,
            "last_used_at": session.last_used_at,
            "expires_at": session.expires_at,
        }
        for session in sessions
    ]


@router.delete("/sessions/{session_id}", status_code=204)
async def revoke_session(
    session_id: str,
    response: Response,
    current_auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
):
    revoked_session_id = await SessionRepository(db).revoke_by_id_for_user(
        session_id,
        current_auth.user.id,
    )
    if revoked_session_id is None:
        raise HTTPException(status_code=404, detail="Session not found")

    if current_auth.session and current_auth.session.id == session_id:
        clear_refresh_cookie(response)
    await _publish_session_revocation(revoked_session_id)
    response.status_code = 204


@router.post("/sessions/revoke-others")
async def revoke_other_sessions(
    current_auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
):
    if current_auth.session is None:
        raise HTTPException(status_code=401, detail="Active session required")

    revoked_session_ids = await SessionRepository(db).revoke_other_active_sessions(
        current_auth.user.id,
        current_auth.session.id,
    )
    for session_id in revoked_session_ids:
        await _publish_session_revocation(session_id)

    return {"revoked_session_ids": revoked_session_ids}


@router.get(
    "/me/key-envelope",
    response_model=KeyEnvelopeResponseSchema,
    response_model_exclude_none=True,
)
async def get_key_envelope(
    response: Response,
    current_user=Depends(get_current_user),
):
    response.headers["Cache-Control"] = "no-store"
    return _key_envelope_payload(
        key_id=getattr(current_user, "active_e2ee_key_id", None),
        status="active",
        public_key=current_user.public_key,
        encrypted_private_key=current_user.encrypted_private_key,
        private_key_iv=current_user.private_key_iv,
    )


@router.get("/me/call-ice")
async def get_call_ice_servers(
    response: Response,
    current_user=Depends(get_current_user),
):
    """Return public STUN and short-lived TURN credentials for one session."""
    response.headers["Cache-Control"] = "no-store"
    try:
        ice_servers = build_ice_servers(
            username=current_user.username,
            stun_urls=settings.WEBRTC_STUN_URLS,
            turn_urls=settings.WEBRTC_TURN_URLS,
            turn_shared_secret=settings.TURN_SHARED_SECRET,
            turn_credential_ttl_seconds=settings.TURN_CREDENTIAL_TTL_SECONDS,
        )
    except ValueError as error:
        logger.error("Invalid WebRTC ICE configuration: %s", error)
        raise HTTPException(
            status_code=503,
            detail="WebRTC relay configuration is unavailable",
        ) from error
    return {"ice_servers": ice_servers}


@router.get(
    "/me/e2ee-keys/{key_id}/key-envelope",
    response_model=KeyEnvelopeResponseSchema,
    response_model_exclude_none=True,
)
async def get_owned_key_envelope(
    key_id: UUID,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return an encrypted historical envelope to its owner only."""
    response.headers["Cache-Control"] = "no-store"
    key = await UserRepository(db).get_e2ee_key_by_id(current_user, str(key_id))
    if key is None:
        raise HTTPException(status_code=404, detail="E2EE key not found")

    return _key_envelope_payload(
        key_id=key.id,
        status=key.status,
        public_key=key.public_key,
        encrypted_private_key=key.encrypted_private_key,
        private_key_iv=key.private_key_iv,
    )


@router.get(
    "/me/e2ee-keys/key-envelopes",
    response_model=list[KeyEnvelopeResponseSchema],
    response_model_exclude_none=True,
)
async def list_owned_key_envelopes(
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """List encrypted active and historical envelopes for the current owner."""
    response.headers["Cache-Control"] = "no-store"
    keys = await UserRepository(db).list_e2ee_keys(current_user)
    return [
        _key_envelope_payload(
            key_id=key.id,
            status=key.status,
            public_key=key.public_key,
            encrypted_private_key=key.encrypted_private_key,
            private_key_iv=key.private_key_iv,
        )
        for key in keys
    ]


@router.put("/me/key-envelope")
async def update_key_envelope(
    data: UpdateKeyEnvelopeSchema,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"

    if is_key_envelope_v2(current_user.encrypted_private_key):
        return {"status": "already_current", "version": 2}

    if not verify_password(data.password, current_user.password_hash):
        raise HTTPException(status_code=403, detail="Invalid credentials")

    repo = UserRepository(db)
    await repo.update_key_envelope(current_user, data.key_envelope)
    return {"status": "migrated", "version": 2}


@router.post(
    "/me/e2ee-keys/rotate",
    response_model=E2EEKeyRotationResponseSchema,
)
async def rotate_e2ee_key(
    data: RotateE2EEKeySchema,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Install a new client-generated identity key and retain the old one for history."""
    response.headers["Cache-Control"] = "no-store"
    if not verify_password(data.password, current_user.password_hash):
        raise HTTPException(status_code=403, detail="Invalid credentials")

    try:
        active_key, retired_key = await UserRepository(db).rotate_e2ee_key(
            current_user,
            data.public_key,
            data.key_envelope,
        )
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error

    return {
        "active_key": _public_e2ee_key_payload(active_key),
        "retired_key_id": retired_key.id,
    }


@router.get(
    "/user/{username}/e2ee-keys/active",
    response_model=PublicE2EEKeySchema,
)
async def get_active_e2ee_key(
    username: str,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """Return a contact's current public identity key, never its envelope."""
    response.headers["Cache-Control"] = "no-store"
    repo = UserRepository(db)
    db_user = await repo.get_by_username(username)
    if db_user is None:
        raise HTTPException(status_code=404, detail="User not found")

    active_key = await repo.get_active_e2ee_key(db_user)
    if active_key is None:
        raise HTTPException(status_code=404, detail="Active E2EE key not found")

    return _public_e2ee_key_payload(active_key)


@router.get(
    "/user/{username}/e2ee-keys/{key_id}",
    response_model=PublicE2EEKeySchema,
)
async def get_e2ee_key(
    username: str,
    key_id: UUID,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """Return a public historical key only when it belongs to the contact."""
    response.headers["Cache-Control"] = "no-store"
    repo = UserRepository(db)
    db_user = await repo.get_by_username(username)
    if db_user is None:
        raise HTTPException(status_code=404, detail="User not found")

    key = await repo.get_e2ee_key_by_id(db_user, str(key_id))
    if key is None:
        raise HTTPException(status_code=404, detail="E2EE key not found")

    return _public_e2ee_key_payload(key)


@router.get("/user/{username}", response_model=PublicUserSchema)
async def get_user(username: str, db: AsyncSession = Depends(get_db)):
    repo = UserRepository(db)
    db_user = await repo.get_by_username(username)
    if not db_user:
        return JSONResponse(status_code=404, content={"error": "User not found"})

    is_online = await redis_mgr.check_online(username)
    return {
        "id": db_user.id,  # <-- ТЕПЕРЬ ОТДАЕМ ID НА ФРОНТЕНД
        "username": db_user.username,
        "display_name": db_user.display_name,
        "bio": db_user.bio,
        "avatar_url": db_user.avatar_url,
        "public_key": db_user.public_key,
        "is_online": is_online,
    }


@router.get("/search")
async def search_users(
    q: str = "", exclude: str = "", db: AsyncSession = Depends(get_db)
):
    if not q:
        return []
    repo = UserRepository(db)
    users = await repo.search_users(q, exclude)

    results = []
    for u in users:
        results.append(
            {
                "username": u.username,
                "display_name": u.display_name,
                "bio": u.bio,
                "avatar_url": u.avatar_url,
                "is_online": await redis_mgr.check_online(u.username),
            }
        )
    return results


# --- ВОСКРЕШАЕМ ЭНДПОИНТ ОБНОВЛЕНИЯ ПРОФИЛЯ ---
@router.post("/user/update")
async def update_profile(
    data: UpdateProfileSchema,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    repo = UserRepository(db)
    updated_user = await repo.update_user_profile(
        current_user.username,
        data.display_name,
        data.bio,
    )
    if not updated_user:
        return JSONResponse(status_code=404, content={"error": "User not found"})

    return {
        "status": "success",
        "display_name": updated_user.display_name,
        "bio": updated_user.bio,
    }


@router.post("/user/avatar")
async def update_avatar(
    data: UpdateAvatarSchema,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Persist a validated, size-limited public avatar data URL."""
    updated_user = await UserRepository(db).update_user_avatar(
        current_user.username,
        data.avatar_data_url,
    )
    if not updated_user:
        raise HTTPException(status_code=404, detail="User not found")
    response.headers["Cache-Control"] = "no-store"
    return {"avatar_url": updated_user.avatar_url}


@router.delete("/user/avatar", status_code=204)
async def delete_avatar(
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    updated_user = await UserRepository(db).update_user_avatar(
        current_user.username,
        None,
    )
    if not updated_user:
        raise HTTPException(status_code=404, detail="User not found")
    response.headers["Cache-Control"] = "no-store"


@router.get("/history")
async def get_history(
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    repo = MessageRepository(db)
    messages = await repo.get_history(current_user.username, current_user.id)
    return [serialize_message(message) for message in messages]


@router.get("/history/page")
async def get_history_page(
    before_id: int | None = Query(default=None, ge=1),
    limit: int = Query(default=50, ge=1, le=100),
    unread_only: bool = Query(default=False),
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    repo = MessageRepository(db)
    messages = await repo.get_history_page(
        current_user.username,
        current_user.id,
        before_id=before_id,
        limit=limit + 1,
        unread_only=unread_only,
    )
    has_more = len(messages) > limit
    if has_more:
        messages = messages[1:]

    return {
        "messages": [serialize_message(message) for message in messages],
        "next_before_id": messages[0].id if has_more and messages else None,
        "unread_counts": await repo.get_unread_counts(
            current_user.username,
            current_user.id,
        ),
        "chat_partners": await repo.get_chat_partners(
            current_user.username,
            current_user.id,
        ),
    }


@router.get("/me")
async def me(current_user=Depends(get_current_user)):
    return {
        "status": "success",
        "user": {
            "id": current_user.id,
            "username": current_user.username,
            "email": current_user.email,
            "display_name": current_user.display_name,
            "bio": current_user.bio,
            "avatar_url": current_user.avatar_url,
            "is_verified": current_user.is_verified,
            "is_active": current_user.is_active,
        },
    }
