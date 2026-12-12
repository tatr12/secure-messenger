from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db, redis_mgr
from app.dependencies import get_current_user
from app.repositories import MessageRepository, UserRepository

router = APIRouter(prefix="/messages", tags=["Messages"])


@router.delete(
    "/conversations/{partner_username}/self", status_code=status.HTTP_204_NO_CONTENT
)
async def clear_conversation_for_self(
    partner_username: str,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if partner_username == current_user.username:
        raise HTTPException(status_code=400, detail="Cannot clear your own chat")

    partner = await UserRepository(db).get_by_username(partner_username)
    if partner is None:
        raise HTTPException(status_code=404, detail="Chat partner not found")

    await MessageRepository(db).clear_conversation_for_user(
        user_id=current_user.id,
        partner_id=partner.id,
    )
    response.headers["Cache-Control"] = "no-store"


@router.delete(
    "/conversations/{partner_username}/both", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_conversation_for_both(
    partner_username: str,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if partner_username == current_user.username:
        raise HTTPException(status_code=400, detail="Cannot delete your own chat")

    partner = await UserRepository(db).get_by_username(partner_username)
    if partner is None:
        raise HTTPException(status_code=404, detail="Chat partner not found")

    await MessageRepository(db).delete_conversation_for_both(
        current_user.username,
        partner.username,
    )
    response.headers["Cache-Control"] = "no-store"
    await redis_mgr.publish_message(
        "messenger_routing",
        {
            "type": "conversation_deleted",
            "partner": current_user.username,
            "to": partner.username,
        },
    )


@router.delete("/{message_id}/self", status_code=status.HTTP_204_NO_CONTENT)
async def hide_message_for_self(
    message_id: int,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    hidden = await MessageRepository(db).hide_for_user(
        user_id=current_user.id,
        username=current_user.username,
        message_id=message_id,
    )
    if not hidden:
        raise HTTPException(status_code=404, detail="Message not found")
    response.headers["Cache-Control"] = "no-store"
