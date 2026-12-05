import json
import uuid
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from .config import settings
from .db import SessionLocal
from .models import Event, Outbox
from .queue import redis_client


LEASE_SECONDS = max(15, int(getattr(settings, "OUTBOX_LEASE_SECONDS", 60)))
BATCH_SIZE = max(1, int(getattr(settings, "OUTBOX_BATCH_SIZE", 50)))


async def publish_batch(stream_names: tuple[str, ...] | None = None) -> int:
    """Publish due outbox rows at-least-once; duplicate XADD after a crash is expected."""
    now = datetime.utcnow()
    token = uuid.uuid4().hex
    claimed = []

    async with SessionLocal() as session:
        async with session.begin():
            filters = [
                Outbox.published_at.is_(None),
                Outbox.next_attempt_at <= now,
                (Outbox.locked_until.is_(None) | (Outbox.locked_until < now)),
            ]
            if stream_names is not None:
                filters.append(Outbox.stream_name.in_(stream_names))
            result = await session.execute(
                select(Outbox)
                .join(Event, Event.id == Outbox.event_id)
                .where(*filters, Event.status != "delivered")
                .order_by(Outbox.created_at)
                .limit(BATCH_SIZE)
                .with_for_update(skip_locked=True)
            )
            rows = result.scalars().all()
            for row in rows:
                row.lock_token = token
                row.locked_until = now + timedelta(seconds=LEASE_SECONDS)
                row.attempts += 1
                claimed.append((row.id, row.event_payload, row.stream_name or settings.STREAM))

    published = 0
    for outbox_id, payload, row_stream_name in claimed:
        try:
            await redis_client.xadd(
                row_stream_name,
                {"event": json.dumps(payload, separators=(",", ":"))},
            )
        except Exception as exc:
            async with SessionLocal() as session:
                async with session.begin():
                    row = await session.get(Outbox, outbox_id)
                    if row and row.lock_token == token and row.published_at is None:
                        delay = min(300, 2 ** min(row.attempts, 8))
                        row.last_error = str(exc)[:2000]
                        row.next_attempt_at = datetime.utcnow() + timedelta(seconds=delay)
                        row.lock_token = None
                        row.locked_until = None
            continue

        async with SessionLocal() as session:
            async with session.begin():
                row = await session.get(Outbox, outbox_id)
                if row and row.lock_token == token and row.published_at is None:
                    row.published_at = datetime.utcnow()
                    row.last_error = None
                    row.lock_token = None
                    row.locked_until = None
                    published += 1
    return published
