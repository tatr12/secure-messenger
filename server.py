import asyncio
import json
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from prometheus_fastapi_instrumentator import Instrumentator
from sqlalchemy import text

from app.config import settings
from app.database import engine, Base, redis_mgr
from app.services import socket_manager
from app.routers import (
    attachments,
    auth,
    chat_preferences,
    channels,
    contacts,
    messages,
    websocket,
)

logger = logging.getLogger(__name__)


# Фоновый слушатель Pub/Sub Redis (перенесен в глобальный цикл)
async def redis_pubsub_listener():
    pubsub = redis_mgr.client.pubsub()
    await pubsub.subscribe("messenger_routing")
    try:
        async for message in pubsub.listen():
            if message["type"] == "message":
                packet = json.loads(message["data"])
                target_user = packet.get("to")
                # Отправляем сообщение юзеру, если он подключен к ЭТОМУ серверу
                await socket_manager.send_personal_message(packet, target_user)
    except Exception:
        pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Ожидание Postgres и накат таблиц
    retries = 5
    while retries > 0:
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
            logger.info("PostgreSQL connection established")
            break
        except Exception:
            retries -= 1
            logger.warning(
                "PostgreSQL is not ready; retries remaining=%d",
                retries,
            )
            await asyncio.sleep(2)

    # Запуск Redis
    redis_mgr.connect()
    pubsub_task = asyncio.create_task(redis_mgr.subscribe_and_route())

    logger.info("Backend startup complete")
    yield
    pubsub_task.cancel()


app = FastAPI(lifespan=lifespan)

Instrumentator().instrument(app).expose(app)


@app.get("/health")
async def health_check():
    return {"status": "ok"}


async def _dependencies_ready() -> bool:
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
        if redis_mgr.client is None:
            return False
        await redis_mgr.client.ping()
        return True
    except Exception:
        logger.warning("Readiness check failed", exc_info=True)
        return False


@app.get("/health/ready")
async def readiness_check():
    if await _dependencies_ready():
        return {"status": "ready"}
    return JSONResponse(status_code=503, content={"status": "not_ready"})


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Подключаем наши чистые роутеры
app.include_router(auth.router)
app.include_router(attachments.router)
app.include_router(chat_preferences.router)
app.include_router(channels.router)
app.include_router(contacts.router)
app.include_router(messages.router)
app.include_router(websocket.router)

if __name__ == "__main__":
    import uvicorn

    uvicorn.run("server:app", host="0.0.0.0", port=8000, reload=True)
