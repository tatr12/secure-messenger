from urllib.parse import urlparse

from pydantic_settings import BaseSettings, SettingsConfigDict


def as_sync_database_url(database_url: str) -> str:
    return database_url.replace(
        "postgresql+asyncpg://",
        "postgresql+psycopg://",
        1,
    )


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        extra="ignore",
    )

    DATABASE_URL: str
    REDIS_URL: str

    SMTP_HOST: str = "mailpit"
    SMTP_PORT: int = 1025
    SMTP_FROM: str = "noreply@messenger.local"
    PUBLIC_BASE_URL: str = "http://127.0.0.1:5174"

    JWT_SECRET_KEY: str
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    SESSION_COOKIE_NAME: str = "voiden_refresh"
    CORS_ORIGINS: str = "http://localhost:5174,http://127.0.0.1:5174"
    AUTH_LOGIN_RATE_LIMIT: int = 8
    AUTH_LOGIN_RATE_WINDOW_SECONDS: int = 15 * 60
    AUTH_REGISTER_RATE_LIMIT: int = 5
    AUTH_REGISTER_RATE_WINDOW_SECONDS: int = 60 * 60
    AUTH_VERIFY_RATE_LIMIT: int = 20
    AUTH_VERIFY_RATE_WINDOW_SECONDS: int = 15 * 60
    AUTH_REFRESH_RATE_LIMIT: int = 30
    AUTH_REFRESH_RATE_WINDOW_SECONDS: int = 60
    ATTACHMENT_MAX_CIPHERTEXT_BYTES: int = 5 * 1024 * 1024 + 16
    ATTACHMENT_USER_QUOTA_BYTES: int = 100 * 1024 * 1024
    WEBRTC_STUN_URLS: str = ""
    WEBRTC_TURN_URLS: str = ""
    TURN_SHARED_SECRET: str = ""
    TURN_CREDENTIAL_TTL_SECONDS: int = 3600

    @property
    def cors_origins(self) -> list[str]:
        origins = (origin.strip() for origin in self.CORS_ORIGINS.split(","))
        return [origin for origin in origins if origin]

    @property
    def refresh_cookie_secure(self) -> bool:
        return urlparse(self.PUBLIC_BASE_URL).scheme == "https"


settings = Settings()
