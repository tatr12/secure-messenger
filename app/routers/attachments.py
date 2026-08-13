from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user
from app.models import EncryptedAttachmentTable
from app.repositories import (
    AttachmentConflictError,
    AttachmentRepository,
    UserRepository,
)

router = APIRouter(prefix="/attachments", tags=["Encrypted Attachments"])


async def read_limited_ciphertext(request: Request, limit: int) -> bytes:
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > limit:
                raise HTTPException(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail="Encrypted attachment is too large",
                )
        except ValueError as error:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid Content-Length header",
            ) from error

    ciphertext = bytearray()
    async for chunk in request.stream():
        ciphertext.extend(chunk)
        if len(ciphertext) > limit:
            ciphertext.clear()
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Encrypted attachment is too large",
            )

    if not ciphertext:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Encrypted attachment is empty",
        )
    return bytes(ciphertext)


@router.post("/{attachment_id}", status_code=status.HTTP_201_CREATED)
async def upload_attachment(
    attachment_id: UUID,
    request: Request,
    recipient: str = Query(min_length=1, max_length=255),
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    media_type = request.headers.get("content-type", "").split(";", 1)[0]
    if media_type.strip().lower() != "application/octet-stream":
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Encrypted attachments require application/octet-stream",
        )
    if recipient == current_user.username:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Attachment recipient must be another user",
        )

    recipient_user = await UserRepository(db).get_by_username(recipient)
    if recipient_user is None or not recipient_user.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Attachment recipient not found",
        )

    ciphertext = await read_limited_ciphertext(
        request,
        settings.ATTACHMENT_MAX_CIPHERTEXT_BYTES,
    )
    repository = AttachmentRepository(db)
    await repository.lock_sender(current_user.username)
    existing = await repository.get_by_id(str(attachment_id))
    if existing is None:
        current_usage = await repository.get_sender_usage(current_user.username)
        if current_usage + len(ciphertext) > settings.ATTACHMENT_USER_QUOTA_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Encrypted attachment quota exceeded",
            )

    attachment = EncryptedAttachmentTable(
        id=str(attachment_id),
        sender=current_user.username,
        receiver=recipient,
        ciphertext=ciphertext,
        ciphertext_size=len(ciphertext),
    )
    try:
        saved, created = await repository.save_idempotent(attachment)
    except AttachmentConflictError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Attachment id already contains different ciphertext",
        ) from error

    return {
        "id": saved.id,
        "ciphertext_size": saved.ciphertext_size,
        "created": created,
    }


@router.get("/{attachment_id}")
async def download_attachment(
    attachment_id: UUID,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    attachment = await AttachmentRepository(db).get_by_id(str(attachment_id))
    if attachment is None or current_user.username not in {
        attachment.sender,
        attachment.receiver,
    }:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Encrypted attachment not found",
        )

    return Response(
        content=attachment.ciphertext,
        media_type="application/octet-stream",
        headers={
            "Cache-Control": "no-store",
            "Content-Disposition": "attachment",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_attachment(
    attachment_id: UUID,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    repository = AttachmentRepository(db)
    attachment = await repository.get_by_id(str(attachment_id))
    if attachment is None or attachment.sender != current_user.username:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Encrypted attachment not found",
        )

    await repository.delete(attachment)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
