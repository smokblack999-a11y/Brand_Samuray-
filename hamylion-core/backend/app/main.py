import hashlib
import secrets
import time
import uuid
from datetime import datetime, timedelta

from fastapi import Depends, FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from .auth import ensure_bootstrap_project, validate_api_key
from .config import settings
from .db import SessionLocal
from .models import Event, Outbox, WebSocketTicket
from . import queue
from .security import RequestBodyLimitMiddleware
from .schemas import EventRequest, EventResponse
from .websocket import manager

app = FastAPI(title="HAMYLION Core", version="3.2.0")
app.add_middleware(
    RequestBodyLimitMiddleware,
    max_bytes=settings.MAX_REQUEST_BODY_BYTES,
)


async def _enforce_rate_limit(project_id: str, action: str, limit: int) -> None:
    window = int(time.time()) // settings.RATE_LIMIT_WINDOW_SECONDS
    key = f"rate:{action}:{project_id}:{window}"
    try:
        count = await queue.redis_client.eval(
            "local n = redis.call('INCR', KEYS[1]); "
            "if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; "
            "return n",
            1,
            key,
            settings.RATE_LIMIT_WINDOW_SECONDS + 1,
        )
    except Exception as exc:
        # Fail closed: don't silently disable abuse controls during a Redis outage.
        raise HTTPException(status_code=503, detail="Rate limiter unavailable") from exc
    if count > limit:
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded",
            headers={"Retry-After": str(settings.RATE_LIMIT_WINDOW_SECONDS)},
        )


@app.on_event("startup")
async def startup():
    # Schema is provisioned by the one-shot migration service before API startup.
    await ensure_bootstrap_project()


@app.get("/health")
async def health():
    return {"status": "ok", "service": "hamylion-core", "version": "3.2.0"}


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
    await _enforce_rate_limit(project_id, "events", settings.EVENTS_PER_WINDOW)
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
    await _enforce_rate_limit(project_id, "replay", settings.EVENTS_PER_WINDOW)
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
    await _enforce_rate_limit(project_id, "ws-ticket", settings.WS_TICKETS_PER_WINDOW)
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
async def websocket_endpoint(websocket: WebSocket, ticket: str = Query(...)):
    origin = websocket.headers.get("origin")
    if origin and origin.rstrip("/") not in settings.WS_ALLOWED_ORIGINS:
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

    await manager.connect(project_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        await manager.disconnect(project_id, websocket)
