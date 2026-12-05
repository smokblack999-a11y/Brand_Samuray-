import asyncio
import hashlib
import json
import secrets
import uuid
from datetime import datetime, timedelta

from fastapi import Depends, FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from . import queue
from .auth import ensure_bootstrap_project, validate_api_key
from .config import settings
from .db import SessionLocal
from .models import Event, Outbox, WebSocketTicket
from .schemas import EventRequest, EventResponse
from .websocket import listener_ready, manager, websocket_pubsub_listener
from .websocket_limits import acquire as acquire_websocket_lease, release as release_websocket_lease, renew as renew_websocket_lease
from .security import RequestBodyLimitMiddleware


def websocket_origin_allowed(origin: str | None, allowed_origins: set[str]) -> bool:
    # Browsers always send Origin. Permit origin-less native clients only because
    # they must still prove possession of a short-lived, one-use ticket.
    return origin is None or origin in allowed_origins

app = FastAPI(title="HAMYLION Core", version="3.1.0")
app.add_middleware(RequestBodyLimitMiddleware, max_bytes=settings.MAX_REQUEST_BODY_BYTES)


@app.on_event("startup")
async def startup():
    # Schema is provisioned by the one-shot migration service before API startup.
    await ensure_bootstrap_project()
    app.state.websocket_pubsub_task = asyncio.create_task(websocket_pubsub_listener())


@app.on_event("shutdown")
async def shutdown():
    task = getattr(app.state, "websocket_pubsub_task", None)
    if task is not None:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


@app.get("/health")
async def health():
    if not listener_ready.is_set():
        raise HTTPException(status_code=503, detail="WebSocket delivery listener is not ready")
    try:
        await queue.redis_client.ping()
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Redis is unavailable") from exc
    return {"status": "ok", "service": "hamylion-core", "version": "3.1.0", "websocket_delivery": "ready"}


def _event_dict(event: Event) -> dict:
    return {
        "event_id": event.id,
        "type": event.event_type,
        "payload": event.payload,
        "status": event.status,
        "attempts": event.attempts,
        "created_at": event.created_at,
        "dispatched_at": event.dispatched_at,
        "delivered_at": event.delivered_at,
        "last_error": event.last_error,
    }


def _event_payload(event: Event) -> dict:
    return {
        "id": event.id,
        "project_id": event.project_id,
        "type": event.event_type,
        "payload": event.payload,
    }


@app.post("/v1/events", response_model=EventResponse)
async def create_event(request: EventRequest, project_id: str = Depends(validate_api_key)):
    # Canonical JSON serialization makes the fallback key stable for nested payloads.
    canonical = __import__("json").dumps(
        {"type": request.type, "payload": request.payload},
        sort_keys=True, separators=(",", ":"), ensure_ascii=False,
    )
    idem = request.idempotency_key or hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    async with SessionLocal() as session:
        result = await session.execute(
            select(Event).where(Event.project_id == project_id, Event.idempotency_key == idem)
        )
        found = result.scalar_one_or_none()
        if found:
            if found.event_type != request.type or found.payload != request.payload:
                raise HTTPException(status_code=409, detail="Idempotency key reused with a different request")
            return EventResponse(event_id=found.id, status=found.status)

        event = Event(
            id=f"evt_{uuid.uuid4().hex}",
            project_id=project_id,
            event_type=request.type,
            payload=request.payload,
            status="queued",
            idempotency_key=idem,
        )
        session.add(event)
        session.add(Outbox(
            id=f"obx_{uuid.uuid4().hex}",
            event_id=event.id,
            project_id=project_id,
            event_payload=_event_payload(event),
            stream_name=settings.STREAM,
            next_attempt_at=datetime.utcnow(),
        ))
        try:
            # Event and Outbox are committed atomically. Redis is not called here.
            await session.commit()
        except IntegrityError:
            await session.rollback()
            result = await session.execute(
                select(Event).where(Event.project_id == project_id, Event.idempotency_key == idem)
            )
            found = result.scalar_one()
            if found.event_type != request.type or found.payload != request.payload:
                raise HTTPException(status_code=409, detail="Idempotency key reused with a different request")
            return EventResponse(event_id=found.id, status=found.status)

    return EventResponse(event_id=event.id, status="queued")


@app.get("/v1/events/{event_id}")
async def get_event(event_id: str, project_id: str = Depends(validate_api_key)):
    async with SessionLocal() as session:
        result = await session.execute(
            select(Event).where(Event.id == event_id, Event.project_id == project_id)
        )
        event = result.scalar_one_or_none()
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    return _event_dict(event)


@app.post("/v1/events/{event_id}/ack")
async def ack_event(event_id: str, project_id: str = Depends(validate_api_key)):
    async with SessionLocal() as session:
        result = await session.execute(
            select(Event).where(Event.id == event_id, Event.project_id == project_id)
            .with_for_update()
        )
        event = result.scalar_one_or_none()
        if not event:
            raise HTTPException(status_code=404, detail="Event not found")
        if event.status not in ("processing", "dispatched", "delivered"):
            raise HTTPException(status_code=409, detail="Event has not been dispatched")
        event.status = "delivered"
        event.delivered_at = event.delivered_at or datetime.utcnow()
        # Delivery ACK wins over a late worker failure/finalizer.
        event.processing_started_at = None
        event.processing_owner = None
        await session.commit()
    return {"event_id": event_id, "status": "delivered"}


@app.post("/v1/events/{event_id}/replay")
async def replay_event(event_id: str, project_id: str = Depends(validate_api_key)):
    async with SessionLocal() as session:
        async with session.begin():
            result = await session.execute(
                select(Event).where(Event.id == event_id, Event.project_id == project_id)
                .with_for_update()
            )
            event = result.scalar_one_or_none()
            if not event:
                raise HTTPException(status_code=404, detail="Event not found")
            event.status = "queued"
            event.attempts = 0
            event.next_attempt_at = None
            event.last_error = None
            event.dispatched_at = None
            event.delivered_at = None
            result = await session.execute(select(Outbox).where(Outbox.event_id == event.id))
            outbox = result.scalar_one_or_none()
            if outbox is None:
                outbox = Outbox(
                    id=f"obx_{uuid.uuid4().hex}",
                    event_id=event.id,
                    project_id=event.project_id,
                    event_payload=_event_payload(event),
                    stream_name=settings.STREAM,
                )
                session.add(outbox)
            else:
                outbox.event_payload = _event_payload(event)
                outbox.stream_name = settings.STREAM
                outbox.published_at = None
                outbox.next_attempt_at = datetime.utcnow()
                outbox.locked_until = None
                outbox.lock_token = None
                outbox.last_error = None
    return {"event_id": event_id, "status": "queued"}


@app.get("/v1/events")
async def list_events(
    status: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    project_id: str = Depends(validate_api_key),
):
    async with SessionLocal() as session:
        stmt = select(Event).where(Event.project_id == project_id)
        if status:
            stmt = stmt.where(Event.status == status)
        stmt = stmt.order_by(Event.created_at.desc()).limit(limit)
        result = await session.execute(stmt)
        rows = result.scalars().all()
    return {"events": [_event_dict(row) for row in rows]}


@app.post("/v1/ws-ticket")
async def create_websocket_ticket(project_id: str = Depends(validate_api_key)):
    raw_ticket = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_ticket.encode("utf-8")).hexdigest()
    now = datetime.utcnow()
    async with SessionLocal() as session:
        session.add(WebSocketTicket(
            token_hash=token_hash,
            project_id=project_id,
            expires_at=now + timedelta(seconds=45),
        ))
        await session.commit()
    # Only the hash is persisted. The raw ticket is returned once to the authenticated client.
    return {"ticket": raw_ticket, "expires_in_seconds": 45}


@app.websocket("/v1/ws")
async def websocket_endpoint(websocket: WebSocket):
    origin = websocket.headers.get("origin")
    if not websocket_origin_allowed(origin, settings.WEBSOCKET_ALLOWED_ORIGINS):
        await websocket.close(code=1008)
        return

    # The ticket is sent in the first application frame, never in the URL.
    # This prevents URL/query logging from disclosing bearer credentials.
    await websocket.accept()
    try:
        raw_message = await asyncio.wait_for(websocket.receive_text(), timeout=5)
        message = json.loads(raw_message)
        if not isinstance(message, dict) or message.get("type") != "auth":
            raise ValueError("invalid authentication frame")
        ticket = message.get("ticket")
        if not isinstance(ticket, str) or not 32 <= len(ticket) <= 256:
            raise ValueError("invalid ticket")
    except (asyncio.TimeoutError, ValueError, json.JSONDecodeError, WebSocketDisconnect):
        await websocket.close(code=1008)
        return

    token_hash = hashlib.sha256(ticket.encode("utf-8")).hexdigest()
    now = datetime.utcnow()
    async with SessionLocal() as session:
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
        project_id = result.scalar_one_or_none()
        await session.commit()
    if not project_id:
        await websocket.close(code=1008)
        return

    connection_id = uuid.uuid4().hex
    try:
        acquired, connection_id = await acquire_websocket_lease(project_id, connection_id)
    except Exception:
        await websocket.close(code=1013)
        return
    if not acquired:
        await websocket.close(code=1013)
        return

    await manager.connect(project_id, websocket, accepted=True)

    async def keep_lease_alive():
        while True:
            await asyncio.sleep(settings.WEBSOCKET_CONNECTION_RENEW_SECONDS)
            try:
                renewed = await renew_websocket_lease(project_id, connection_id)
            except Exception:
                renewed = False
            if not renewed:
                await websocket.close(code=1013)
                return

    renewal_task = asyncio.create_task(keep_lease_alive())
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        renewal_task.cancel()
        await asyncio.gather(renewal_task, return_exceptions=True)
        await manager.disconnect(project_id, websocket)
        try:
            await release_websocket_lease(project_id, connection_id)
        except Exception:
            # The lease expires automatically if Redis is unavailable during cleanup.
            pass
