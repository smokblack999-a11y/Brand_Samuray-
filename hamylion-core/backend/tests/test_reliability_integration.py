import asyncio
import hashlib
from datetime import datetime, timedelta
from uuid import uuid4

import pytest
import redis.asyncio as redis
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, text, update
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.db as db_module
import app.main as main_module
import app.outbox as outbox_module
import app.queue as queue_module
import worker as worker_module
from app.auth import validate_api_key
from app.config import settings
from app.main import app
from app.models import Base, Event, Outbox, WebSocketTicket
from app.outbox import publish_batch
from app.queue import DEAD_LETTER_STREAM


@pytest.fixture(autouse=True)
async def isolated_services(monkeypatch):
    # A fresh NullPool engine/client per test prevents async resources crossing event loops.
    test_engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    sessions = async_sessionmaker(test_engine, expire_on_commit=False)
    test_redis = redis.from_url(settings.REDIS_URL, decode_responses=True)

    monkeypatch.setattr(db_module, "engine", test_engine)
    monkeypatch.setattr(db_module, "SessionLocal", sessions)
    monkeypatch.setattr(main_module, "SessionLocal", sessions)
    monkeypatch.setattr(outbox_module, "SessionLocal", sessions)
    monkeypatch.setattr(queue_module, "redis_client", test_redis)
    monkeypatch.setattr(outbox_module, "redis_client", test_redis)
    monkeypatch.setattr(worker_module, "SessionLocal", sessions)
    monkeypatch.setattr(worker_module, "redis_client", test_redis)

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    await test_redis.flushdb()

    yield {"engine": test_engine, "sessions": sessions, "redis": test_redis}

    app.dependency_overrides.pop(validate_api_key, None)
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.execute(text("DROP TABLE IF EXISTS schema_migrations CASCADE"))
    await test_redis.flushdb()
    await test_redis.aclose()
    await test_engine.dispose()


@pytest.mark.asyncio
async def test_concurrent_duplicate_requests_create_one_event_and_outbox(isolated_services):
    sessions = isolated_services["sessions"]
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
    assert len({response.json()["event_id"] for response in responses}) == 1

    async with AsyncClient(transport=transport, base_url="http://test") as client:
        mismatch = await client.post(
            "/v1/events",
            json={
                "type": "lead_created",
                "payload": {"lead": {"id": 99}},
                "idempotency_key": "same-request-key",
            },
        )
    assert mismatch.status_code == 409

    async with sessions() as session:
        events = await session.scalar(select(func.count()).select_from(Event))
        outboxes = await session.scalar(select(func.count()).select_from(Outbox))
    assert events == 1
    assert outboxes == 1


@pytest.mark.asyncio
async def test_outbox_survives_redis_failure_and_publishes_after_recovery(isolated_services, monkeypatch):
    sessions = isolated_services["sessions"]
    test_redis = isolated_services["redis"]
    event_id = "evt_" + uuid4().hex
    async with sessions() as session:
        session.add(Outbox(
            id="obx_" + uuid4().hex,
            event_id=event_id,
            project_id="integration-project",
            event_payload={"id": event_id, "project_id": "integration-project", "type": "test", "payload": {}},
            stream_name=settings.STREAM,
            next_attempt_at=datetime.utcnow() - timedelta(seconds=1),
        ))
        await session.commit()

    original_xadd = test_redis.xadd

    async def unavailable(*args, **kwargs):
        raise ConnectionError("simulated Redis outage")

    monkeypatch.setattr(test_redis, "xadd", unavailable)
    assert await publish_batch() == 0

    async with sessions() as session:
        row = (await session.execute(select(Outbox).where(Outbox.event_id == event_id))).scalar_one()
        assert row.published_at is None
        assert "simulated Redis outage" in row.last_error
        row.next_attempt_at = datetime.utcnow() - timedelta(seconds=1)
        row.lock_token = None
        row.locked_until = None
        await session.commit()

    monkeypatch.setattr(test_redis, "xadd", original_xadd)
    assert await publish_batch() == 1
    messages = await test_redis.xrange(settings.STREAM)
    assert len(messages) == 1
    assert event_id in messages[0][1]["event"]

    async with sessions() as session:
        row = (await session.execute(select(Outbox).where(Outbox.event_id == event_id))).scalar_one()
        assert row.published_at is not None


@pytest.mark.asyncio
async def test_two_workers_cannot_claim_same_event(isolated_services):
    sessions = isolated_services["sessions"]
    event_id = "evt_" + uuid4().hex
    async with sessions() as session:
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
        async with sessions() as session:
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
async def test_websocket_ticket_is_single_use_under_concurrency(isolated_services):
    sessions = isolated_services["sessions"]
    raw_ticket = "integration-ticket-" + uuid4().hex
    token_hash = hashlib.sha256(raw_ticket.encode("utf-8")).hexdigest()
    async with sessions() as session:
        session.add(WebSocketTicket(
            token_hash=token_hash,
            project_id="integration-project",
            expires_at=datetime.utcnow() + timedelta(seconds=45),
        ))
        await session.commit()

    async def consume():
        async with sessions() as session:
            now = datetime.utcnow()
            result = await session.execute(
                update(WebSocketTicket)
                .where(
                    WebSocketTicket.token_hash == token_hash,
                    WebSocketTicket.expires_at > now,
                    WebSocketTicket.used_at.is_(None),
                )
                .values(used_at=now)
                .returning(WebSocketTicket.project_id)
            )
            project = result.scalar_one_or_none()
            await session.commit()
            return project

    results = await asyncio.gather(consume(), consume())
    assert results.count("integration-project") == 1
    assert results.count(None) == 1


@pytest.mark.asyncio
async def test_migration_upgrades_legacy_schema_and_backfills_pending_events(isolated_services):
    from migrate import migrate

    test_engine = isolated_services["engine"]
    sessions = isolated_services["sessions"]
    async with test_engine.begin() as conn:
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

    await asyncio.gather(migrate(), migrate())

    async with sessions() as session:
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


@pytest.mark.asyncio
async def test_dead_letter_state_and_stream_publish_are_atomic_via_outbox(isolated_services):
    sessions = isolated_services["sessions"]
    test_redis = isolated_services["redis"]
    event_id = "evt_" + uuid4().hex
    owner = "worker-" + uuid4().hex

    async with sessions() as session:
        session.add(Event(
            id=event_id,
            project_id="integration-project",
            event_type="lead_created",
            payload={"lead_id": 7},
            status="processing",
            attempts=settings.MAX_RETRIES,
            idempotency_key=uuid4().hex,
            processing_started_at=datetime.utcnow(),
            processing_owner=owner,
        ))
        session.add(Outbox(
            id="obx_" + uuid4().hex,
            event_id=event_id,
            project_id="integration-project",
            event_payload={"id": event_id, "project_id": "integration-project", "type": "lead_created", "payload": {"lead_id": 7}},
            stream_name=settings.STREAM,
            published_at=datetime.utcnow(),
        ))
        await session.commit()

    await worker_module.mark_failed(event_id, owner, RuntimeError("retry budget exhausted"))

    async with sessions() as session:
        event = (await session.execute(select(Event).where(Event.id == event_id))).scalar_one()
        outbox = (await session.execute(select(Outbox).where(Outbox.event_id == event_id))).scalar_one()
        assert event.status == "deadletter"
        assert outbox.stream_name == DEAD_LETTER_STREAM
        assert outbox.published_at is None
        assert outbox.event_payload["error"] == "retry budget exhausted"

    assert await publish_batch() == 1
    messages = await test_redis.xrange(DEAD_LETTER_STREAM)
    assert len(messages) == 1
    assert event_id in messages[0][1]["event"]


@pytest.mark.asyncio
async def test_stale_legacy_dispatch_recreates_missing_outbox(isolated_services):
    sessions = isolated_services["sessions"]
    event_id = "evt_" + uuid4().hex
    async with sessions() as session:
        session.add(Event(
            id=event_id,
            project_id="integration-project",
            event_type="lead_created",
            payload={"lead_id": 19},
            status="dispatched",
            attempts=1,
            idempotency_key=uuid4().hex,
            dispatched_at=datetime.utcnow() - timedelta(seconds=settings.ACK_TIMEOUT_SECONDS + 5),
        ))
        await session.commit()

    await worker_module.requeue_stale()

    async with sessions() as session:
        event = (await session.execute(select(Event).where(Event.id == event_id))).scalar_one()
        outbox = (await session.execute(select(Outbox).where(Outbox.event_id == event_id))).scalar_one()
    assert event.status == "queued"
    assert outbox.published_at is None
    assert outbox.stream_name == settings.STREAM
    assert outbox.event_payload["id"] == event_id
