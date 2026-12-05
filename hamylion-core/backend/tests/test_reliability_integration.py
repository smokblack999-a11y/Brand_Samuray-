import asyncio
import hashlib
import json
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
from app.websocket import listener_ready, manager, websocket_pubsub_listener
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
async def test_project_rate_limit_is_enforced_and_fails_closed(isolated_services, monkeypatch):
    from fastapi import HTTPException
    from app.auth import enforce_project_rate_limit

    monkeypatch.setattr(settings, "PROJECT_RATE_LIMIT_PER_MINUTE", 2)
    await enforce_project_rate_limit("rate-project")
    await enforce_project_rate_limit("rate-project")
    with pytest.raises(HTTPException) as exc:
        await enforce_project_rate_limit("rate-project")
    assert exc.value.status_code == 429
    assert int(exc.value.headers["Retry-After"]) >= 1


@pytest.mark.asyncio
async def test_project_rate_limit_fails_closed_when_redis_is_unavailable(isolated_services, monkeypatch):
    from fastapi import HTTPException
    from app.auth import enforce_project_rate_limit

    async def unavailable(*args, **kwargs):
        raise ConnectionError("simulated Redis outage")

    monkeypatch.setattr(queue_module.redis_client, "eval", unavailable)
    with pytest.raises(HTTPException) as exc:
        await enforce_project_rate_limit("rate-project")
    assert exc.value.status_code == 503


@pytest.mark.asyncio
async def test_project_rate_limits_are_isolated_by_project(isolated_services, monkeypatch):
    from app.auth import enforce_project_rate_limit

    monkeypatch.setattr(settings, "PROJECT_RATE_LIMIT_PER_MINUTE", 1)
    await enforce_project_rate_limit("project-a")
    await enforce_project_rate_limit("project-b")
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as exc:
        await enforce_project_rate_limit("project-a")
    assert exc.value.status_code == 429


@pytest.mark.asyncio
async def test_request_body_limit_rejects_oversized_chunked_body():
    from app.security import RequestBodyLimitMiddleware

    async def downstream(scope, receive, send):
        raise AssertionError("oversized body must not reach the application")

    middleware = RequestBodyLimitMiddleware(downstream, max_bytes=8)
    messages = iter([
        {"type": "http.request", "body": b"123456", "more_body": True},
        {"type": "http.request", "body": b"789", "more_body": False},
    ])
    sent = []

    async def receive():
        return next(messages)

    async def send(message):
        sent.append(message)

    await middleware({"type": "http", "headers": []}, receive, send)
    assert sent[0]["status"] == 413
    assert b"Request body too large" in sent[1]["body"]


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


def test_websocket_origin_allowlist_is_exact():
    from app.main import websocket_origin_allowed

    allowed = {"https://console.example.com", "https://admin.example.com"}
    assert websocket_origin_allowed("https://console.example.com", allowed)
    assert not websocket_origin_allowed("https://console.example.com.evil.test", allowed)
    assert not websocket_origin_allowed("http://console.example.com", allowed)
    assert websocket_origin_allowed(None, allowed)
    assert not websocket_origin_allowed("https://console.example.com", set())


class _FakeWebSocket:
    def __init__(self, origin=None, first_message=None):
        self.headers = {} if origin is None else {"origin": origin}
        self.first_message = first_message
        self.accept_calls = 0
        self.close_codes = []
        self.messages = 0
        self.sent = []

    async def send_json(self, value):
        self.sent.append(value)

    async def accept(self):
        self.accept_calls += 1

    async def close(self, code=1000):
        self.close_codes.append(code)

    async def receive_text(self):
        self.messages += 1
        if self.messages == 1 and self.first_message is not None:
            return self.first_message
        from starlette.websockets import WebSocketDisconnect
        raise WebSocketDisconnect(code=1000)


@pytest.mark.asyncio
async def test_worker_websocket_broadcast_reaches_api_process_via_redis(isolated_services):
    socket = _FakeWebSocket()
    await manager.connect("pubsub-project", socket, accepted=True)
    listener = asyncio.create_task(websocket_pubsub_listener())
    try:
        redis_client = isolated_services["redis"]
        subscribed = False
        for _ in range(40):
            subscriptions = await redis_client.pubsub_numsub("hamylion:ws:deliver")
            if subscriptions and subscriptions[0][1] >= 1:
                subscribed = True
                break
            await asyncio.sleep(0.05)
        assert subscribed, "API listener did not subscribe to Redis delivery channel"
        assert listener_ready.is_set()

        delivered = await manager.broadcast(
            "pubsub-project",
            {"event_id": "evt_cross_process", "type": "lead_created"},
        )
        assert delivered == 1
        assert socket.sent == [{"event_id": "evt_cross_process", "type": "lead_created"}]
    finally:
        listener.cancel()
        await asyncio.gather(listener, return_exceptions=True)
        assert not listener_ready.is_set()
        await manager.disconnect("pubsub-project", socket)


@pytest.mark.asyncio
async def test_health_returns_503_until_redis_delivery_listener_is_ready(isolated_services):
    from fastapi import HTTPException

    listener_ready.clear()
    with pytest.raises(HTTPException) as exc:
        await main_module.health()
    assert exc.value.status_code == 503


@pytest.mark.asyncio
async def test_worker_broadcast_returns_zero_when_api_has_no_project_socket(isolated_services):
    listener = asyncio.create_task(websocket_pubsub_listener())
    try:
        redis_client = isolated_services["redis"]
        for _ in range(40):
            subscriptions = await redis_client.pubsub_numsub("hamylion:ws:deliver")
            if subscriptions and subscriptions[0][1] >= 1:
                break
            await asyncio.sleep(0.05)
        delivered = await manager.broadcast("empty-project", {"event_id": "evt_no_socket"})
        assert delivered == 0
    finally:
        listener.cancel()
        await asyncio.gather(listener, return_exceptions=True)


@pytest.mark.asyncio
async def test_websocket_connection_quota_is_distributed_and_project_scoped(isolated_services, monkeypatch):
    from app.websocket_limits import acquire, release, renew, _key

    monkeypatch.setattr(settings, "WEBSOCKET_MAX_CONNECTIONS_PER_PROJECT", 1)
    monkeypatch.setattr(settings, "WEBSOCKET_CONNECTION_LEASE_SECONDS", 30)

    allowed, first_id = await acquire("quota-project", "connection-one")
    assert allowed
    assert await renew("quota-project", first_id)

    denied, _ = await acquire("quota-project", "connection-two")
    assert not denied

    other_project_allowed, other_id = await acquire("other-project", "connection-three")
    assert other_project_allowed

    await release("quota-project", first_id)
    after_release, fourth_id = await acquire("quota-project", "connection-four")
    assert after_release

    await release("other-project", other_id)
    await release("quota-project", fourth_id)


@pytest.mark.asyncio
async def test_websocket_connection_quota_reclaims_expired_leases(isolated_services, monkeypatch):
    from app.websocket_limits import acquire, _key

    monkeypatch.setattr(settings, "WEBSOCKET_MAX_CONNECTIONS_PER_PROJECT", 1)
    key = _key("stale-quota-project")
    await isolated_services["redis"].zadd(key, {"dead-connection": 1})
    allowed, connection_id = await acquire("stale-quota-project", "live-connection")
    assert allowed
    assert await isolated_services["redis"].zcard(key) == 1


@pytest.mark.asyncio
async def test_websocket_endpoint_authenticates_ticket_and_accepts_only_once(isolated_services, monkeypatch):
    sessions = isolated_services["sessions"]
    raw_ticket = "websocket-handshake-" + uuid4().hex
    token_hash = hashlib.sha256(raw_ticket.encode("utf-8")).hexdigest()
    async with sessions() as session:
        session.add(WebSocketTicket(
            token_hash=token_hash,
            project_id="integration-project",
            expires_at=datetime.utcnow() + timedelta(seconds=45),
        ))
        await session.commit()

    monkeypatch.setattr(
        settings,
        "WEBSOCKET_ALLOWED_ORIGINS",
        {"https://console.example.com"},
    )
    socket = _FakeWebSocket(
        origin="https://console.example.com",
        first_message=json.dumps({"type": "auth", "ticket": raw_ticket}),
    )
    await main_module.websocket_endpoint(socket)

    assert socket.accept_calls == 1
    assert socket.close_codes == []
    async with sessions() as session:
        ticket = (await session.execute(
            select(WebSocketTicket).where(WebSocketTicket.token_hash == token_hash)
        )).scalar_one()
        assert ticket.used_at is not None


@pytest.mark.asyncio
async def test_websocket_endpoint_rejects_unlisted_origin_before_accept(isolated_services, monkeypatch):
    monkeypatch.setattr(
        settings,
        "WEBSOCKET_ALLOWED_ORIGINS",
        {"https://console.example.com"},
    )
    socket = _FakeWebSocket(
        origin="https://console.example.com.attacker.invalid",
        first_message=json.dumps({"type": "auth", "ticket": "not-a-real-ticket-value"}),
    )
    await main_module.websocket_endpoint(socket)
    assert socket.accept_calls == 0
    assert socket.close_codes == [1008]


@pytest.mark.asyncio
async def test_websocket_endpoint_rejects_replayed_ticket(isolated_services, monkeypatch):
    sessions = isolated_services["sessions"]
    raw_ticket = "websocket-replay-" + uuid4().hex
    token_hash = hashlib.sha256(raw_ticket.encode("utf-8")).hexdigest()
    async with sessions() as session:
        session.add(WebSocketTicket(
            token_hash=token_hash,
            project_id="integration-project",
            expires_at=datetime.utcnow() + timedelta(seconds=45),
            used_at=datetime.utcnow(),
        ))
        await session.commit()

    monkeypatch.setattr(settings, "WEBSOCKET_ALLOWED_ORIGINS", {"https://console.example.com"})
    socket = _FakeWebSocket(
        origin="https://console.example.com",
        first_message=json.dumps({"type": "auth", "ticket": raw_ticket}),
    )
    await main_module.websocket_endpoint(socket)
    assert socket.accept_calls == 1
    assert socket.close_codes == [1008]


@pytest.mark.asyncio
async def test_websocket_ticket_cleanup_removes_expired_and_old_used_rows(isolated_services):
    sessions = isolated_services["sessions"]
    now = datetime.utcnow()
    async with sessions() as session:
        session.add_all([
            WebSocketTicket(
                token_hash=hashlib.sha256(uuid4().hex.encode()).hexdigest(),
                project_id="integration-project",
                expires_at=now - timedelta(seconds=1),
            ),
            WebSocketTicket(
                token_hash=hashlib.sha256(uuid4().hex.encode()).hexdigest(),
                project_id="integration-project",
                expires_at=now + timedelta(days=1),
                used_at=now - timedelta(days=2),
            ),
            WebSocketTicket(
                token_hash=hashlib.sha256(uuid4().hex.encode()).hexdigest(),
                project_id="integration-project",
                expires_at=now + timedelta(seconds=45),
            ),
        ])
        await session.commit()

    await worker_module.cleanup_websocket_tickets()

    async with sessions() as session:
        remaining = await session.scalar(select(func.count()).select_from(WebSocketTicket))
    assert remaining == 1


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


class _CrashOnEnter:
    async def __aenter__(self):
        raise SystemExit("simulated process termination")

    async def __aexit__(self, exc_type, exc, tb):
        return False


@pytest.mark.asyncio
async def test_outbox_crash_after_xadd_recovers_with_documented_duplicate(isolated_services, monkeypatch):
    sessions = isolated_services["sessions"]
    test_redis = isolated_services["redis"]
    event_id = "evt_" + uuid4().hex
    async with sessions() as session:
        session.add(Outbox(
            id="obx_" + uuid4().hex,
            event_id=event_id,
            project_id="integration-project",
            event_payload={"id": event_id, "project_id": "integration-project", "type": "crash_test", "payload": {}},
            stream_name=settings.STREAM,
            next_attempt_at=datetime.utcnow() - timedelta(seconds=1),
        ))
        await session.commit()

    calls = 0

    def crash_after_publish():
        nonlocal calls
        calls += 1
        if calls == 2:
            return _CrashOnEnter()
        return sessions()

    monkeypatch.setattr(outbox_module, "SessionLocal", crash_after_publish)
    with pytest.raises(SystemExit, match="simulated process termination"):
        await publish_batch()

    # Redis accepted the first XADD, but the process died before marking the row published.
    assert await test_redis.xlen(settings.STREAM) == 1
    monkeypatch.setattr(outbox_module, "SessionLocal", sessions)

    async with sessions() as session:
        row = (await session.execute(select(Outbox).where(Outbox.event_id == event_id))).scalar_one()
        assert row.published_at is None
        assert row.lock_token is not None
        row.locked_until = datetime.utcnow() - timedelta(seconds=1)
        await session.commit()

    assert await publish_batch() == 1
    assert await test_redis.xlen(settings.STREAM) == 2

    async with sessions() as session:
        row = (await session.execute(select(Outbox).where(Outbox.event_id == event_id))).scalar_one()
        assert row.published_at is not None


@pytest.mark.asyncio
async def test_worker_crash_after_websocket_send_rearms_event_after_lease_expiry(isolated_services, monkeypatch):
    sessions = isolated_services["sessions"]
    test_redis = isolated_services["redis"]
    event_id = "evt_" + uuid4().hex
    payload = {
        "id": event_id,
        "project_id": "integration-project",
        "type": "lead_created",
        "payload": {"lead_id": 71},
    }

    async with sessions() as session:
        session.add(Event(
            id=event_id,
            project_id="integration-project",
            event_type="lead_created",
            payload={"lead_id": 71},
            status="queued",
            attempts=0,
            idempotency_key=uuid4().hex,
        ))
        session.add(Outbox(
            id="obx_" + uuid4().hex,
            event_id=event_id,
            project_id="integration-project",
            event_payload=payload,
            stream_name=settings.STREAM,
            published_at=datetime.utcnow(),
        ))
        await session.commit()

    await test_redis.xgroup_create(settings.STREAM, settings.GROUP, id="0", mkstream=True)
    await test_redis.xadd(settings.STREAM, {"event": json.dumps(payload)})
    received = await test_redis.xreadgroup(
        settings.GROUP, "worker-before-crash", {settings.STREAM: ">"}, count=1, block=1
    )
    message_id, fields = received[0][1][0]

    broadcast_calls = []

    async def delivered_to_socket(project_id, message):
        broadcast_calls.append((project_id, message["event_id"]))
        return 1

    monkeypatch.setattr(worker_module.manager, "broadcast", delivered_to_socket)
    calls = 0

    def crash_before_db_finalize():
        nonlocal calls
        calls += 1
        if calls == 2:
            return _CrashOnEnter()
        return sessions()

    monkeypatch.setattr(worker_module, "SessionLocal", crash_before_db_finalize)
    with pytest.raises(SystemExit, match="simulated process termination"):
        await worker_module.process(message_id, fields)

    pending = await test_redis.xpending(settings.STREAM, settings.GROUP)
    assert pending["pending"] == 1
    monkeypatch.setattr(worker_module, "SessionLocal", sessions)

    async with sessions() as session:
        event = (await session.execute(select(Event).where(Event.id == event_id))).scalar_one()
        assert event.status == "processing"
        event.processing_started_at = datetime.utcnow() - timedelta(
            seconds=max(30, settings.ACK_TIMEOUT_SECONDS) + 5
        )
        await session.commit()

    await worker_module.requeue_stale()
    async with sessions() as session:
        event = (await session.execute(select(Event).where(Event.id == event_id))).scalar_one()
        outbox = (await session.execute(select(Outbox).where(Outbox.event_id == event_id))).scalar_one()
        assert event.status == "queued"
        assert event.processing_owner is None
        assert outbox.published_at is None

    # Simulate the replacement worker reclaiming the original pending Redis entry.
    reclaimed = await worker_module.reclaim_pending("worker-after-restart", min_idle_ms=0)
    assert len(reclaimed) == 1
    await worker_module.process(*reclaimed[0])

    async with sessions() as session:
        event = (await session.execute(select(Event).where(Event.id == event_id))).scalar_one()
        assert event.status == "dispatched"
        assert event.processing_owner is None

    # Outbox recovery may also publish a duplicate; DB state prevents a second dispatch.
    assert await publish_batch() == 1
    duplicate = await test_redis.xreadgroup(
        settings.GROUP, "worker-after-restart", {settings.STREAM: ">"}, count=1, block=1
    )
    assert len(duplicate[0][1]) == 1
    await worker_module.process(*duplicate[0][1][0])
    assert len(broadcast_calls) == 2  # original pre-crash send + one retry after restart
    pending_after_recovery = await test_redis.xpending(settings.STREAM, settings.GROUP)
    assert pending_after_recovery["pending"] == 0


@pytest.mark.asyncio
async def test_delivery_ack_cannot_be_reopened_by_late_worker_failure(isolated_services):
    sessions = isolated_services["sessions"]
    event_id = "evt_" + uuid4().hex
    owner = "worker-" + uuid4().hex
    async with sessions() as session:
        session.add(Event(
            id=event_id,
            project_id="integration-project",
            event_type="lead_created",
            payload={},
            status="processing",
            attempts=1,
            idempotency_key=uuid4().hex,
            processing_started_at=datetime.utcnow(),
            processing_owner=owner,
        ))
        await session.commit()

    app.dependency_overrides[validate_api_key] = lambda: "integration-project"
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(f"/v1/events/{event_id}/ack")
    assert response.status_code == 200

    await worker_module.mark_failed(event_id, owner, RuntimeError("late worker exception"))
    async with sessions() as session:
        event = (await session.execute(select(Event).where(Event.id == event_id))).scalar_one()
        assert event.status == "delivered"
        assert event.processing_owner is None
        assert event.last_error is None
