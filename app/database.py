import logging
import time

import redis.asyncio as aioredis
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import declarative_base, sessionmaker

from app.config import settings

logger = logging.getLogger(__name__)

engine = create_async_engine(settings.DATABASE_URL, echo=False)
AsyncSessionLocal = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
Base = declarative_base()


class RedisManager:
    """Класс-синглтон для управления быстрым кэшем Redis"""

    def __init__(self):
        self.client: aioredis.Redis = None

    def connect(self):
        self.client = aioredis.from_url(settings.REDIS_URL, decode_responses=True)

    async def set_online(self, username: str, lease_id: str, ttl: int):
        key = f"presence:{username}"
        now = time.time()
        async with self.client.pipeline() as transaction:
            transaction.zremrangebyscore(key, "-inf", now)
            transaction.zadd(key, {lease_id: now + ttl})
            transaction.expire(key, ttl * 2)
            await transaction.execute()

    async def set_offline(self, username: str, lease_id: str):
        await self.client.zrem(f"presence:{username}", lease_id)

    async def check_online(self, username: str) -> bool:
        return bool(
            await self.client.zcount(f"presence:{username}", f"({time.time()}", "+inf")
        )

    async def publish_message(self, channel: str, data: dict):
        import json

        await self.client.publish(channel, json.dumps(data))

    async def consume_rate_limit(
        self,
        key: str,
        *,
        limit: int,
        window_seconds: int,
    ) -> tuple[bool, int]:
        """Atomically consume one fixed-window request budget in Redis."""
        if self.client is None:
            raise RuntimeError("Redis client is unavailable")

        result = await self.client.eval(
            """
            local current = redis.call('INCR', KEYS[1])
            if current == 1 then
                redis.call('EXPIRE', KEYS[1], ARGV[1])
            end
            return {current, redis.call('TTL', KEYS[1])}
            """,
            1,
            key,
            window_seconds,
        )
        count, ttl = (int(value) for value in result)
        retry_after = max(1, ttl if ttl > 0 else window_seconds)
        return count <= limit, retry_after

    async def subscribe_and_route(self):
        import json

        from app.services import socket_manager  # здесь чтобы избежать circular import

        pubsub = self.client.pubsub()
        await pubsub.subscribe("messenger_routing")

        async for raw in pubsub.listen():
            if raw["type"] != "message":
                continue
            try:
                packet = json.loads(raw["data"])
                if packet.get("type") == "session_revoked":
                    await socket_manager.close_session(packet.get("session_id", ""))
                    continue

                recipient = packet.get("to")
                logger.debug("Redis routing packet type=%s", packet.get("type"))

                if recipient:
                    await socket_manager.send_personal_message(packet, recipient)
            except Exception:
                logger.exception("Redis routing listener failed to process a packet")


redis_mgr = RedisManager()


async def get_db():
    """Генератор сессий для Postgres (Dependency Injection)"""
    async with AsyncSessionLocal() as session:
        yield session
