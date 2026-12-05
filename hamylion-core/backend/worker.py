import asyncio
import json
import os
import uuid
from datetime import datetime, timedelta

from sqlalchemy import and_, case, or_, select, update

from app.config import settings
from app.db import SessionLocal
from app.models import Event, Outbox, WebSocketTicket
from app.outbox import publish_batch
from app.queue import DEAD_LETTER_STREAM, ensure_group, reclaim_pending, redis_client
from app.websocket import manager


def backoff(attempt: int) -> int:
    return min(300, settings.RETRY_BASE_SECONDS * (2 ** max(0, attempt - 1)))


def event_payload(event: Event) -> dict:
    return {
        "id": event.id,
        "project_id": event.project_id,
        "type": event.event_type,
        "payload": event.payload,
    }


async def requeue_stale():
    """Re-arm Outbox for expired dispatch/processing leases; never XADD here."""
    now = datetime.utcnow()
    dispatch_cutoff = now - timedelta(seconds=settings.ACK_TIMEOUT_SECONDS)
    processing_cutoff = now - timedelta(seconds=max(30, settings.ACK_TIMEOUT_SECONDS))
    async with SessionLocal() as session:
        async with session.begin():
            result = await session.execute(
                select(Event)
                .where(
                    or_(
                        (Event.status == "dispatched") & (Event.dispatched_at < dispatch_cutoff),
                        (Event.status == "processing") & (Event.processing_started_at < processing_cutoff),
                    )
                )
                .with_for_update(skip_locked=True)
                .limit(100)
            )
            for event in result.scalars().all():
                event.status = "queued"
                event.next_attempt_at = now
                event.processing_started_at = None
                event.processing_owner = None
                result_outbox = await session.execute(
                    select(Outbox).where(Outbox.event_id == event.id).with_for_update()
                )
                outbox = result_outbox.scalar_one_or_none()
                if outbox is None:
                    outbox = Outbox(
                        id=f"obx_{uuid.uuid4().hex}",
                        event_id=event.id,
                        project_id=event.project_id,
                        event_payload=event_payload(event),
                        stream_name=settings.STREAM,
                        next_attempt_at=now,
                    )
                    session.add(outbox)
                else:
                    outbox.event_payload = event_payload(event)
                    outbox.stream_name = settings.STREAM
                    outbox.published_at = None
                    outbox.next_attempt_at = now
                    outbox.locked_until = None
                    outbox.lock_token = None
                    outbox.last_error = None


async def process(message_id, fields):
    event_data = json.loads(fields["event"])
    event_id = event_data["id"]
    project_id = event_data["project_id"]
    owner = uuid.uuid4().hex
    now = datetime.utcnow()
    lease_cutoff = now - timedelta(seconds=max(30, settings.ACK_TIMEOUT_SECONDS))

    # Atomic DB lease: competing consumers cannot both own the same event.
    async with SessionLocal() as session:
        result = await session.execute(
            update(Event)
            .where(
                Event.id == event_id,
                Event.project_id == project_id,
                or_(
                    and_(
                        Event.status == "queued",
                        or_(Event.next_attempt_at.is_(None), Event.next_attempt_at <= now),
                    ),
                    (Event.status == "processing") & (Event.processing_started_at < lease_cutoff),
                ),
            )
            .values(
                status="processing",
                attempts=Event.attempts + 1,
                processing_started_at=now,
                processing_owner=owner,
            )
            .returning(Event.id)
        )
        claimed = result.scalar_one_or_none()
        await session.commit()

    if not claimed:
        # Another worker owns the lease, or this event is already delivered.
        await redis_client.xack(settings.STREAM, settings.GROUP, message_id)
        return

    try:
        count = await manager.broadcast(project_id, {
            "event_id": event_id,
            "type": event_data["type"],
            "payload": event_data["payload"],
            "status": "dispatched",
        })
        if count == 0:
            raise RuntimeError("no websocket destination")

        async with SessionLocal() as session:
            result = await session.execute(
                update(Event)
                .where(Event.id == event_id, Event.processing_owner == owner)
                .values(
                    status=case((Event.status == "delivered", "delivered"), else_="dispatched"),
                    dispatched_at=datetime.utcnow(),
                    last_error=None,
                    processing_started_at=None,
                    processing_owner=None,
                )
            )
            await session.commit()
            if result.rowcount != 1:
                raise RuntimeError("processing lease lost before finalization")
        await redis_client.xack(settings.STREAM, settings.GROUP, message_id)
    except Exception as exc:
        await mark_failed(event_id, owner, exc)
        # ACK only after the failure/retry state is durable.
        await redis_client.xack(settings.STREAM, settings.GROUP, message_id)


async def mark_failed(event_id: str, owner: str, exc: Exception):
    async with SessionLocal() as session:
        async with session.begin():
            result = await session.execute(
                select(Event).where(
                    Event.id == event_id,
                    Event.processing_owner == owner,
                ).with_for_update()
            )
            event = result.scalar_one_or_none()
            if not event:
                return
            if event.status == "delivered":
                # A client ACK is authoritative; a late worker exception must not reopen it.
                event.processing_started_at = None
                event.processing_owner = None
                return
            error = str(exc)[:2000]
            event.last_error = error
            event.processing_started_at = None
            event.processing_owner = None
            result_outbox = await session.execute(
                select(Outbox).where(Outbox.event_id == event.id).with_for_update()
            )
            outbox = result_outbox.scalar_one_or_none()
            if event.attempts >= settings.MAX_RETRIES:
                event.status = "deadletter"
                event.next_attempt_at = None
                target_stream = DEAD_LETTER_STREAM
                payload = {
                    **event_payload(event),
                    "error": error,
                    "attempts": event.attempts,
                }
            else:
                event.status = "queued"
                retry_at = datetime.utcnow() + timedelta(seconds=backoff(event.attempts))
                event.next_attempt_at = retry_at
                target_stream = settings.STREAM
                payload = event_payload(event)

            # Persist retry/dead-letter publication atomically with Event state.
            if outbox is None:
                outbox = Outbox(
                    id=f"obx_{uuid.uuid4().hex}",
                    event_id=event.id,
                    project_id=event.project_id,
                    event_payload=payload,
                    stream_name=target_stream,
                    next_attempt_at=event.next_attempt_at or datetime.utcnow(),
                )
                session.add(outbox)
            else:
                outbox.event_payload = payload
                outbox.stream_name = target_stream
                outbox.published_at = None
                outbox.next_attempt_at = event.next_attempt_at or datetime.utcnow()
                outbox.locked_until = None
                outbox.lock_token = None
                outbox.last_error = error


async def handle_message(message_id, fields):
    try:
        await process(message_id, fields)
    except Exception:
        # Leave unhandled transport/DB failures pending for XAUTOCLAIM recovery.
        return


async def cleanup_websocket_tickets():
    """Delete expired tickets and used tickets older than one day."""
    now = datetime.utcnow()
    retention_cutoff = now - timedelta(days=1)
    async with SessionLocal() as session:
        await session.execute(
            __import__("sqlalchemy").delete(WebSocketTicket).where(
                (WebSocketTicket.expires_at < now)
                | (WebSocketTicket.used_at.is_not(None) & (WebSocketTicket.used_at < retention_cutoff))
            )
        )
        await session.commit()


async def main():
    await ensure_group()
    consumer = "worker-" + str(os.getpid())
    ticks = 0
    while True:
        try:
            await publish_batch()
            for message_id, fields in await reclaim_pending(consumer):
                await handle_message(message_id, fields)

            messages = await redis_client.xreadgroup(
                settings.GROUP, consumer, {settings.STREAM: ">"}, count=10, block=5000
            )
            for _, entries in messages:
                for message_id, fields in entries:
                    await handle_message(message_id, fields)

            ticks += 1
            if ticks % 6 == 0:
                await requeue_stale()
            if ticks % 120 == 0:
                await cleanup_websocket_tickets()
        except Exception:
            await asyncio.sleep(2)


if __name__ == "__main__":
    asyncio.run(main())
