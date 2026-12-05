import json
from datetime import datetime, timedelta
from uuid import uuid4

import pytest
import redis.asyncio as redis
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.db as db_module
import app.outbox as outbox_module
import app.queue as queue_module
import recover_redis as recovery_module
from app.config import settings
from app.models import Base, Event, Outbox
from app.queue import DEAD_LETTER_STREAM


@pytest.fixture
async def isolated_services(monkeypatch):
    test_engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    sessions = async_sessionmaker(test_engine, expire_on_commit=False)
    test_redis = redis.from_url(settings.REDIS_URL, decode_responses=True)

    monkeypatch.setattr(db_module, "engine", test_engine)
    monkeypatch.setattr(db_module, "SessionLocal", sessions)
    monkeypatch.setattr(outbox_module, "SessionLocal", sessions)
    monkeypatch.setattr(outbox_module, "redis_client", test_redis)
    monkeypatch.setattr(queue_module, "redis_client", test_redis)
    monkeypatch.setattr(recovery_module, "SessionLocal", sessions)
    monkeypatch.setattr(recovery_module, "redis_client", test_redis)

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    await test_redis.flushdb()

    yield {"engine": test_engine, "sessions": sessions, "redis": test_redis}

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.execute(text("DROP TABLE IF EXISTS schema_migrations CASCADE"))
    await test_redis.flushdb()
    await test_redis.aclose()
    await test_engine.dispose()


@pytest.mark.asyncio
async def test_rebuild_redis_from_postgres_and_verify_idempotent_rerun(isolated_services, monkeypatch):
    sessions = isolated_services["sessions"]
    test_redis = isolated_services["redis"]
    monkeypatch.setattr(recovery_module, "SessionLocal", sessions)
    monkeypatch.setattr(recovery_module, "redis_client", test_redis)

    fixtures = [
        ("queued", True),
        ("dispatched", True),
        ("processing", False),  # Missing Outbox is repaired from the durable Event.
        ("deadletter", True),
        ("delivered", True),    # Delivered Events must never be replayed.
    ]
    event_ids = {}
    async with sessions() as session:
        for status, with_outbox in fixtures:
            event_id = "evt_" + uuid4().hex
            event_ids[status] = event_id
            event = Event(
                id=event_id,
                project_id="redis-recovery-project",
                event_type="lead_created",
                payload={"fixture_status": status},
                status=status,
                attempts=3 if status == "deadletter" else 1,
                idempotency_key=uuid4().hex,
                last_error="retry budget exhausted" if status == "deadletter" else None,
                processing_started_at=datetime.utcnow() if status == "processing" else None,
                processing_owner="worker-crashed" if status == "processing" else None,
            )
            session.add(event)
            if with_outbox:
                session.add(Outbox(
                    id="obx_" + uuid4().hex,
                    event_id=event_id,
                    project_id=event.project_id,
                    event_payload={
                        "id": event_id,
                        "project_id": event.project_id,
                        "type": event.event_type,
                        "payload": event.payload,
                    },
                    stream_name=DEAD_LETTER_STREAM if status == "deadletter" else settings.STREAM,
                    published_at=None if status == "delivered" else datetime.utcnow() - timedelta(minutes=5),
                    next_attempt_at=datetime.utcnow() - timedelta(minutes=5),
                ))
        await session.commit()

    result = await recovery_module.rebuild_redis_streams(confirmed=True)
    assert result["status"] == "recovered"
    assert result["requeued_events"] == 3
    assert result["restored_deadletters"] == 1
    assert result["created_outbox_rows"] == 1
    assert result["published_stream_entries"] == 4

    primary = await test_redis.xrange(settings.STREAM)
    deadletters = await test_redis.xrange(DEAD_LETTER_STREAM)
    primary_ids = {json.loads(fields["event"])["id"] for _, fields in primary}
    deadletter_ids = {json.loads(fields["event"])["id"] for _, fields in deadletters}
    assert primary_ids == {
        event_ids["queued"],
        event_ids["dispatched"],
        event_ids["processing"],
    }
    assert deadletter_ids == {event_ids["deadletter"]}
    assert event_ids["delivered"] not in primary_ids | deadletter_ids

    async with sessions() as session:
        rows = (await session.execute(select(Event))).scalars().all()
        states = {row.id: row.status for row in rows}
        assert states[event_ids["queued"]] == "queued"
        assert states[event_ids["dispatched"]] == "queued"
        assert states[event_ids["processing"]] == "queued"
        assert states[event_ids["deadletter"]] == "deadletter"
        assert states[event_ids["delivered"]] == "delivered"

        recovered_outbox = (
            await session.execute(select(Outbox).where(Outbox.event_id == event_ids["processing"]))
        ).scalar_one()
        assert recovered_outbox.published_at is not None
        assert recovered_outbox.stream_name == settings.STREAM
        delivered_outbox = (
            await session.execute(select(Outbox).where(Outbox.event_id == event_ids["delivered"]))
        ).scalar_one()
        assert delivered_outbox.published_at is None

    # A second invocation verifies the durable inventory and does not publish duplicates.
    second = await recovery_module.rebuild_redis_streams(confirmed=True)
    assert second["status"] == "already_recovered"
    assert await test_redis.xlen(settings.STREAM) == 3
    assert await test_redis.xlen(DEAD_LETTER_STREAM) == 1


@pytest.mark.asyncio
async def test_rebuild_refuses_existing_live_stream(isolated_services, monkeypatch):
    test_redis = isolated_services["redis"]
    monkeypatch.setattr(recovery_module, "SessionLocal", isolated_services["sessions"])
    monkeypatch.setattr(recovery_module, "redis_client", test_redis)
    await test_redis.xadd(settings.STREAM, {"event": '{"id":"survivor"}'})

    with pytest.raises(RuntimeError, match="already exists"):
        await recovery_module.rebuild_redis_streams(confirmed=True)


@pytest.mark.asyncio
async def test_rebuild_requires_explicit_confirmation(isolated_services, monkeypatch):
    test_redis = isolated_services["redis"]
    monkeypatch.setattr(recovery_module, "SessionLocal", isolated_services["sessions"])
    monkeypatch.setattr(recovery_module, "redis_client", test_redis)

    with pytest.raises(RuntimeError, match="Explicit confirmation required"):
        await recovery_module.rebuild_redis_streams(confirmed=False)


@pytest.mark.asyncio
async def test_rebuild_detects_missing_stream_entry_after_completion(isolated_services, monkeypatch):
    sessions = isolated_services["sessions"]
    test_redis = isolated_services["redis"]
    monkeypatch.setattr(recovery_module, "SessionLocal", sessions)
    monkeypatch.setattr(recovery_module, "redis_client", test_redis)

    event_id = "evt_" + uuid4().hex
    async with sessions() as session:
        session.add(Event(
            id=event_id,
            project_id="redis-recovery-project",
            event_type="lead_created",
            payload={},
            status="queued",
            attempts=0,
            idempotency_key=uuid4().hex,
        ))
        await session.commit()

    await recovery_module.rebuild_redis_streams(confirmed=True)
    entries = await test_redis.xrange(settings.STREAM)
    assert len(entries) == 1
    await test_redis.xdel(settings.STREAM, entries[0][0])

    with pytest.raises(RuntimeError, match="missing entries"):
        await recovery_module.rebuild_redis_streams(confirmed=True)


@pytest.mark.asyncio
async def test_rebuild_refuses_orphan_outbox(isolated_services, monkeypatch):
    sessions = isolated_services["sessions"]
    test_redis = isolated_services["redis"]
    monkeypatch.setattr(recovery_module, "SessionLocal", sessions)
    monkeypatch.setattr(recovery_module, "redis_client", test_redis)

    async with sessions() as session:
        session.add(Outbox(
            id="obx_orphan_" + uuid4().hex,
            event_id="evt_missing_event",
            project_id="redis-recovery-project",
            event_payload={"id": "evt_missing_event"},
            stream_name=settings.STREAM,
        ))
        await session.commit()

    with pytest.raises(RuntimeError, match="orphan Outbox"):
        await recovery_module.rebuild_redis_streams(confirmed=True)


@pytest.mark.asyncio
async def test_interrupted_staging_can_be_restarted_without_touching_live_streams(isolated_services, monkeypatch):
    sessions = isolated_services["sessions"]
    test_redis = isolated_services["redis"]
    monkeypatch.setattr(recovery_module, "SessionLocal", sessions)
    monkeypatch.setattr(recovery_module, "redis_client", test_redis)

    event_id = "evt_" + uuid4().hex
    async with sessions() as session:
        session.add(Event(
            id=event_id,
            project_id="redis-recovery-project",
            event_type="lead_created",
            payload={"recover": True},
            status="dispatched",
            attempts=1,
            idempotency_key=uuid4().hex,
        ))
        await session.commit()

    keys = recovery_module._keys()

    async def simulate_partial_stage(stream_names=None):
        await test_redis.xadd(
            keys["stage_events"],
            {"event": json.dumps({
                "id": event_id,
                "project_id": "redis-recovery-project",
                "type": "lead_created",
                "payload": {"recover": True},
            })},
        )
        return 0

    monkeypatch.setattr(recovery_module, "publish_batch", simulate_partial_stage)
    with pytest.raises(RuntimeError, match="staging incomplete"):
        await recovery_module.rebuild_redis_streams(confirmed=True)

    assert await test_redis.xlen(keys["stage_events"]) == 1
    assert await test_redis.exists(settings.STREAM) == 0

    monkeypatch.setattr(recovery_module, "publish_batch", outbox_module.publish_batch)
    result = await recovery_module.rebuild_redis_streams(confirmed=True)
    assert result["status"] == "recovered"
    assert await test_redis.xlen(settings.STREAM) == 1
    assert await test_redis.exists(keys["stage_events"]) == 0
