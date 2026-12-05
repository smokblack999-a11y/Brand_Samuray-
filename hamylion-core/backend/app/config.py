import os


class Settings:
    # Fail closed: credentials and service endpoints must be supplied by deployment.
    DATABASE_URL = os.environ["DATABASE_URL"]
    MIGRATION_DATABASE_URL = os.environ.get("MIGRATION_DATABASE_URL", DATABASE_URL)
    APP_DB_USER = os.environ.get("HAMYLION_APP_DB_USER", "")
    APP_DB_PASSWORD = os.environ.get("HAMYLION_APP_DB_PASSWORD", "")
    REDIS_URL = os.environ["REDIS_URL"]
    BOOTSTRAP_API_KEY = os.environ.get("HAMYLION_API_KEY", "")
    MAX_RETRIES = max(1, int(os.getenv("MAX_RETRIES", "5")))
    RETRY_BASE_SECONDS = max(1, int(os.getenv("RETRY_BASE_SECONDS", "2")))
    ACK_TIMEOUT_SECONDS = max(5, int(os.getenv("ACK_TIMEOUT_SECONDS", "60")))
    OUTBOX_LEASE_SECONDS = max(15, int(os.getenv("OUTBOX_LEASE_SECONDS", "60")))
    OUTBOX_BATCH_SIZE = max(1, int(os.getenv("OUTBOX_BATCH_SIZE", "50")))
    WEBSOCKET_ALLOWED_ORIGINS = {origin.strip() for origin in os.getenv("WEBSOCKET_ALLOWED_ORIGINS", "").split(",") if origin.strip()}
    PROJECT_RATE_LIMIT_PER_MINUTE = max(1, int(os.getenv("PROJECT_RATE_LIMIT_PER_MINUTE", "120")))
    MAX_REQUEST_BODY_BYTES = max(1024, int(os.getenv("MAX_REQUEST_BODY_BYTES", str(1024 * 1024))))
    WEBSOCKET_MAX_CONNECTIONS_PER_PROJECT = max(1, int(os.getenv("WEBSOCKET_MAX_CONNECTIONS_PER_PROJECT", "20")))
    WEBSOCKET_CONNECTION_LEASE_SECONDS = max(30, int(os.getenv("WEBSOCKET_CONNECTION_LEASE_SECONDS", "60")))
    WEBSOCKET_CONNECTION_RENEW_SECONDS = min(
        max(5, int(os.getenv("WEBSOCKET_CONNECTION_RENEW_SECONDS", "20"))),
        max(5, WEBSOCKET_CONNECTION_LEASE_SECONDS // 3),
    )
    WEBSOCKET_BROADCAST_ACK_TIMEOUT_SECONDS = max(1, int(os.getenv("WEBSOCKET_BROADCAST_ACK_TIMEOUT_SECONDS", "5")))
    STREAM = os.getenv("HAMYLION_STREAM", "hamylion.events")
    GROUP = os.getenv("HAMYLION_GROUP", "hamylion-workers")


settings = Settings()
