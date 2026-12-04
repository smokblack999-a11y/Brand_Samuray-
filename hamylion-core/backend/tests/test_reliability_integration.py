import asyncio
import hashlib
from datetime import datetime, timedelta
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, update

from app.auth import validate_api_key
from app.config import settings
from app.db import SessionLocal, engine
from app.main import app
from app.models import Base, Event, Outbox, WebSocketTicket
from app.outbox import publish_batch
from app.queue import redis_client


pytestmark = pytest.mark.asyncio(loop_scope="module")


@pytest.fixture(autouse=True)
async def isolated_services():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    await redis_client.flushdb()
    yield
    app.dependency_overrides.pop(validate_api_key, None)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await redis_client.flushdb()


async def test_concurrent_duplicate_requests_create_one_event_and_outbox():
    app.dependency_overrides[validate_api_key] = lambda: "integration-project"
    transport = ASGITransport(app=app)

    async with AsyncClient(transport=transport, base_url="http://test") as client:
        async def submit():
            return await client.post(
                "/v1/events",
                json={
                    "type": "lead_created",
                    "payload": {"lead": {"id": 42, "source": "website"}},
                    "idempotency_key": "same-request-key",
                },
            )

        responses = await asyncio.gather(*[submit() for _ in range(12)])

    assert all(response.status_code == 200 for response in responses)
    event_ids = {response.json()["event_id"] for response in responses}
    assert len(event_ids) == 1

    async with SessionLocal() as session:
        events = await session.scalar(select(func.count()).select_from(Event))
        outboxes = await session.scalar(select(func.count()).select_from(Outbox))
    assert events == 1
    assert outboxes == 1


@pytest.mark.asyncio
async def test_outbox_survives_redis_failure_and_publishes_after_recovery(monkeypatch):
    event_id = "evt_" + uuid4().hex
    async with SessionLocal() as session:
        session.add(Outbox(
            id="obx_" + uuid4().hex,
            event_id=event_id,
            project_id="integration-project",
            event_payload={"id": event_id, "project_id": "integration-project", "type": "test", "payload": {}},
            stream_name=settings.STREAM,
            next_attempt_at=datetime.utcnow() - timedelta(seconds=1),
        ))
        await session.commit()

    original_xadd = redis_client.xadd

    async def unavailable(*args, **kwargs):
        raise ConnectionError("simulated Redis outage")

    monkeypatch.setattr(redis_client, "xadd", unavailable)
    assert await publish_batch() == 0

    async with SessionLocal() as session:
        row = (await session.execute(select(Outbox).where(Outbox.event_id == event_id))).scalar_one()
        assert row.published_at is None
        assert "simulated Redis outage" in row.last_error
        row.next_attempt_at = datetime.utcnow() - timedelta(seconds=1)
        row.lock_token = None
        row.locked_until = None
        await session.commit()

    monkeypatch.setattr(redis_client, "xadd", original_xadd)
    assert await publish_batch() == 1
    messages = await redis_client.xrange(settings.STREAM)
    assert len(messages) == 1
    assert event_id in messages[0][1]["event"]

    async with SessionLocal() as session:
        row = (await session.execute(select(Outbox).where(Outbox.event_id == event_id))).scalar_one()
        assert row.published_at is not None


@pytest.mark.asyncio
async def test_two_workers_cannot_claim_same_event():
    event_id = "evt_" + uuid4().hex
    async with SessionLocal() as session:
        session.add(Event(
            id=event_id,
            project_id="integration-project",
            event_type="lead_created",
            payload={},
            status="queued",
            attempts=0,
            idempotency_key=uuid4().hex,
        ))
        await session.commit()

    async def claim(owner):
        async with SessionLocal() as session:
            result = await session.execute(
                update(Event)
                .where(Event.id == event_id, Event.status == "queued")
                .values(
                    status="processing",
                    processing_started_at=datetime.utcnow(),
                    processing_owner=owner,
                )
                .returning(Event.id)
            )
            claimed = result.scalar_one_or_none()
            await session.commit()
            return claimed

    results = await asyncio.gather(claim("worker-a"), claim("worker-b"))
    assert sum(result is not None for result in results) == 1


@pytest.mark.asyncio
async def test_websocket_ticket_is_single_use_under_concurrency():
    raw_ticket = "integration-ticket-" + uuid4().hex
    token_hash = hashlib.sha256(raw_ticket.encode("utf-8")).hexdigest()
    async with SessionLocal() as session:
        session.add(WebSocketTicket(
            token_hash=token_hash,
            project_id="integration-project",
            expires_at=datetime.utcnow() + timedelta(seconds=45),
        ))
        await session.commit()

    async def consume():
        async with SessionLocal() as session:
            result = await session.execute(
                update(WebSocketTicket)
                .where(
                    WebSocketTicket.token_hash == token_hash,
                    WebSocketTicket.expires_at > datetime.utcnow(),
                    WebSocketTicket.used_at.is_(None),
                )
                .values(used_at=datetime.utcnow())
                .returning(WebSocketTicket.project_id)
            )
            project = result.scalar_one_or_none()
            await session.commit()
            return project

    results = await asyncio.gather(consume(), consume())
    assert results.count("integration-project") == 1
    assert results.count(None) == 1


@pytest.mark.asyncio
async def test_migration_upgrades_legacy_schema_and_backfills_pending_events():
    from sqlalchemy import text
    from migrate import migrate

    async with engine.begin() as conn:
        await conn.execute(text(
            "DROP TABLE IF EXISTS websocket_tickets, outbox, events, projects, schema_migrations CASCADE"
        ))
        await conn.execute(text("""
            CREATE TABLE projects (
                id VARCHAR(128) PRIMARY KEY,
                api_key_hash VARCHAR(64) NOT NULL UNIQUE,
                created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
            )
        """))
        await conn.execute(text("""
            CREATE TABLE events (
                id VARCHAR(64) PRIMARY KEY,
                project_id VARCHAR(128) NOT NULL,
                event_type VARCHAR(128) NOT NULL,
                payload JSONB NOT NULL,
                status VARCHAR(32) NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                idempotency_key VARCHAR(256) NOT NULL,
                last_error TEXT NULL,
                next_attempt_at TIMESTAMP WITHOUT TIME ZONE NULL,
                created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW(),
                dispatched_at TIMESTAMP WITHOUT TIME ZONE NULL,
                delivered_at TIMESTAMP WITHOUT TIME ZONE NULL,
                CONSTRAINT uq_event_project_idempotency UNIQUE(project_id, idempotency_key)
            )
        """))
        for idx, status in enumerate(("queued", "queue_error", "processing", "delivered")):
            await conn.execute(text("""
                INSERT INTO events(id, project_id, event_type, payload, status, attempts, idempotency_key)
                VALUES (:id, 'migration-project', 'lead_created', '{}'::jsonb, :status, 0, :idem)
            """), {"id": f"legacy-{idx}", "status": status, "idem": f"legacy-idem-{idx}"})

    await migrate()

    async with SessionLocal() as session:
        pending_outbox = await session.scalar(select(func.count()).select_from(Outbox))
        queued_events = await session.scalar(
            select(func.count()).select_from(Event).where(Event.status == "queued")
        )
        versions = await session.execute(text("SELECT version FROM schema_migrations"))
        version_rows = versions.scalars().all()
        streams = await session.execute(select(Outbox.stream_name))
        stream_names = streams.scalars().all()

    assert pending_outbox == 3
    assert queued_events == 3
    assert version_rows == ["0003_one_time_websocket_tickets"]
    assert stream_names == [settings.STREAM] * 3
