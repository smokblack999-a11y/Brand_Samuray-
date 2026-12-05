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
    STREAM = os.getenv("HAMYLION_STREAM", "hamylion.events")
    GROUP = os.getenv("HAMYLION_GROUP", "hamylion-workers")
    MAX_REQUEST_BODY_BYTES = max(1024, int(os.getenv("HAMYLION_MAX_REQUEST_BODY_BYTES", "1048576")))
    RATE_LIMIT_WINDOW_SECONDS = max(1, int(os.getenv("HAMYLION_RATE_LIMIT_WINDOW_SECONDS", "60")))
    EVENTS_PER_WINDOW = max(1, int(os.getenv("HAMYLION_EVENTS_PER_WINDOW", "120")))
    WS_TICKETS_PER_WINDOW = max(1, int(os.getenv("HAMYLION_WS_TICKETS_PER_WINDOW", "30")))
    WS_ALLOWED_ORIGINS = frozenset(
        origin.strip().rstrip("/")
        for origin in os.getenv("HAMYLION_WS_ALLOWED_ORIGINS", "").split(",")
        if origin.strip()
    )


settings = Settings()
