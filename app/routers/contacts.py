from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db, redis_mgr
from app.dependencies import get_current_user
from app.repositories import ContactRepository, UserRepository
from app.schemas import ContactResponseSchema

router = APIRouter(prefix="/contacts", tags=["Contacts"])


async def serialize_contact(contact, user) -> dict:
    return {
        "username": user.username,
        "display_name": user.display_name,
        "bio": user.bio,
        "avatar_url": user.avatar_url,
        "is_online": await redis_mgr.check_online(user.username),
        "added_at": contact.created_at,
    }


@router.get("", response_model=list[ContactResponseSchema])
async def list_contacts(
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    contacts = await ContactRepository(db).list_for_owner(current_user.id)
    return [await serialize_contact(contact, user) for contact, user in contacts]


@router.post(
    "/{username}",
    response_model=ContactResponseSchema,
    status_code=status.HTTP_201_CREATED,
)
async def add_contact(
    username: str,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    if username == current_user.username:
        raise HTTPException(status_code=400, detail="Cannot add yourself as a contact")

    user_repository = UserRepository(db)
    contact_user = await user_repository.get_by_username(username)
    if contact_user is None or not getattr(contact_user, "is_active", True):
        raise HTTPException(status_code=404, detail="Contact user not found")

    contact, created = await ContactRepository(db).add_for_owner(
        current_user.id,
        contact_user.id,
    )
    if not created:
        response.status_code = status.HTTP_200_OK
    return await serialize_contact(contact, contact_user)


@router.delete("/{username}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_contact(
    username: str,
    response: Response,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "no-store"
    contact_user = await UserRepository(db).get_by_username(username)
    if contact_user is None:
        raise HTTPException(status_code=404, detail="Contact user not found")

    removed = await ContactRepository(db).remove_for_owner(
        current_user.id,
        contact_user.id,
    )
    if not removed:
        raise HTTPException(status_code=404, detail="Contact not found")
