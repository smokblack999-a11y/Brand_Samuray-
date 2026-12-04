import asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models import Base


MIGRATION_VERSION = "0003_one_time_websocket_tickets"
LOCK_KEY = 7319042201


async def migrate():
    engine = create_async_engine(settings.MIGRATION_DATABASE_URL, pool_pre_ping=True)
    async with engine.connect() as conn:
        await conn.execute(text("SELECT pg_advisory_lock(:key)"), {"key": LOCK_KEY})
        await conn.commit()
        try:
            async with conn.begin():
                # Bootstrap missing tables for fresh installs. Existing tables are altered below.
                await conn.run_sync(Base.metadata.create_all)
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS schema_migrations (
                        version VARCHAR(128) PRIMARY KEY,
                        applied_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
                    )
                """))
                await conn.execute(text("""
                    ALTER TABLE events
                    ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMP WITHOUT TIME ZONE NULL
                """))
                await conn.execute(text("""
                    ALTER TABLE events
                    ADD COLUMN IF NOT EXISTS processing_owner VARCHAR(64) NULL
                """))
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS outbox (
                        id VARCHAR(64) PRIMARY KEY,
                        event_id VARCHAR(64) NOT NULL UNIQUE,
                        project_id VARCHAR(128) NOT NULL,
                        event_payload JSONB NOT NULL,
                        attempts INTEGER NOT NULL DEFAULT 0,
                        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW(),
                        next_attempt_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW(),
                        locked_until TIMESTAMP WITHOUT TIME ZONE NULL,
                        lock_token VARCHAR(64) NULL,
                        published_at TIMESTAMP WITHOUT TIME ZONE NULL,
                        last_error TEXT NULL
                    )
                """))
                await conn.execute(text("""
                    CREATE INDEX IF NOT EXISTS ix_outbox_due
                    ON outbox (published_at, next_attempt_at, locked_until)
                """))
                await conn.execute(text("""
                    ALTER TABLE outbox
                    ADD COLUMN IF NOT EXISTS stream_name VARCHAR(256) NOT NULL DEFAULT 'hamylion.events'
                """))
                # Preserve previously accepted-but-not-published events during upgrade.
                await conn.execute(text("""
                    INSERT INTO outbox (
                        id, event_id, project_id, event_payload, stream_name, attempts,
                        created_at, next_attempt_at
                    )
                    SELECT
                        'obx_' || md5(e.id),
                        e.id,
                        e.project_id,
                        jsonb_build_object(
                            'id', e.id,
                            'project_id', e.project_id,
                            'type', e.event_type,
                            'payload', e.payload
                        ),
                        :stream_name,
                        0,
                        NOW(),
                        COALESCE(e.next_attempt_at, NOW())
                    FROM events e
                    WHERE e.status IN ('queued', 'queue_error', 'processing')
                    ON CONFLICT (event_id) DO NOTHING
                """), {"stream_name": settings.STREAM})
                await conn.execute(text("""
                    UPDATE events SET status = 'queued'
                    WHERE status IN ('queue_error', 'processing')
                """))
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS websocket_tickets (
                        token_hash VARCHAR(64) PRIMARY KEY,
                        project_id VARCHAR(128) NOT NULL,
                        expires_at TIMESTAMP WITHOUT TIME ZONE NOT NULL,
                        used_at TIMESTAMP WITHOUT TIME ZONE NULL,
                        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
                    )
                """))
                await conn.execute(text("""
                    CREATE INDEX IF NOT EXISTS ix_websocket_tickets_project_id
                    ON websocket_tickets (project_id)
                """))
                await conn.execute(text("""
                    CREATE INDEX IF NOT EXISTS ix_websocket_tickets_expires_at
                    ON websocket_tickets (expires_at)
                """))
                await conn.execute(text("""
                    INSERT INTO schema_migrations(version)
                    VALUES (:version) ON CONFLICT (version) DO NOTHING
                """), {"version": MIGRATION_VERSION})

                # This Compose database is dedicated to HAMYLION; prevent inherited PUBLIC CREATE.
                await conn.execute(text("REVOKE CREATE ON SCHEMA public FROM PUBLIC"))

                # Runtime API/Worker role must never be the privileged migration account.
                if settings.APP_DB_USER and settings.APP_DB_PASSWORD:
                    migration_user = await conn.scalar(text("SELECT current_user"))
                    if settings.APP_DB_USER == migration_user:
                        raise RuntimeError("HAMYLION_APP_DB_USER must differ from the migration database user")
                    role_exists = await conn.scalar(
                        text("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :user)"),
                        {"user": settings.APP_DB_USER},
                    )
                    role_template = (
                        "SELECT format('ALTER ROLE %I WITH NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT LOGIN PASSWORD %L', CAST(:user AS text), CAST(:password AS text))"
                        if role_exists else
                        "SELECT format('CREATE ROLE %I WITH NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT LOGIN PASSWORD %L', CAST(:user AS text), CAST(:password AS text))"
                    )
                    role_sql = await conn.scalar(
                        text(role_template),
                        {"user": settings.APP_DB_USER, "password": settings.APP_DB_PASSWORD},
                    )
                    await conn.execute(text(role_sql))
                    grants = [
                        "SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), CAST(:role AS text))",
                        "SELECT format('GRANT USAGE ON SCHEMA public TO %I', CAST(:role AS text))",
                        "SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', CAST(:role AS text))",
                        "SELECT format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', CAST(:role AS text))",
                        "SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', current_user, CAST(:role AS text))",
                        "SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I', current_user, CAST(:role AS text))",
                    ]
                    for statement in grants:
                        sql = await conn.scalar(text(statement), {"role": settings.APP_DB_USER})
                        await conn.execute(text(sql))
                    revoke_sql = await conn.scalar(
                        text("SELECT format('REVOKE ALL PRIVILEGES ON TABLE schema_migrations FROM %I', CAST(:role AS text))"),
                        {"role": settings.APP_DB_USER},
                    )
                    await conn.execute(text(revoke_sql))
            await conn.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": LOCK_KEY})
            await conn.commit()
        except Exception:
            # Closing the connection releases the session-scoped advisory lock.
            raise
        finally:
            await engine.dispose()


if __name__ == "__main__":
    asyncio.run(migrate())
