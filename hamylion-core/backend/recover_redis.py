import argparse
import asyncio
from datetime import datetime
import json

from sqlalchemy import select, func

from app.config import settings
from app.db import SessionLocal
from app.models import Event, Outbox
from app.outbox import publish_batch
from app.queue import DEAD_LETTER_STREAM, ensure_group, redis_client


RECOVERABLE_STATUSES = ("queued", "queue_error", "processing", "dispatched", "deadletter")
ACTIVE_STATUSES = ("queued", "queue_error", "processing", "dispatched")


async def _assert_redis_streams_empty() -> None:
    """Refuse a rebuild if either stream still contains entries or pending deliveries."""
    for stream_name in (settings.STREAM, DEAD_LETTER_STREAM):
        length = await redis_client.xlen(stream_name)
        if length:
            raise RuntimeError(
                f"Redis stream {stream_name!r} contains {length} entries; "
                "refusing rebuild to avoid duplicating a partially surviving queue"
            )
        try:
            groups = await redis_client.xinfo_groups(stream_name)
        except Exception as exc:
            if "no such key" in str(exc).lower():
                continue
            raise
        for group in groups:
            pending = int(group.get("pending", 0))
            if pending:
                raise RuntimeError(
                    f"Redis stream {stream_name!r} group {group.get('name')!r} "
                    f"has {pending} pending deliveries; refusing rebuild"
                )


def _event_payload(event: Event) -> dict:
    return {
        "id": event.id,
        "project_id": event.project_id,
        "type": event.event_type,
        "payload": event.payload,
    }


async def rebuild_redis_streams(*, confirmed: bool = False) -> dict:
    """
    Reconstruct empty Redis Streams from PostgreSQL's durable Event + Outbox records.

    This is an operator-triggered recovery for confirmed Redis data loss, not a
    periodic reconciler. It intentionally refuses non-empty streams.
    """
    if not confirmed:
        raise RuntimeError(
            "Explicit confirmation required: pass --confirm-redis-data-loss "
            "only after verifying Redis stream data was lost"
        )

    await redis_client.ping()
    await _assert_redis_streams_empty()

    now = datetime.utcnow()
    recovered_events = 0
    recovered_deadletters = 0
    created_outbox = 0

    async with SessionLocal() as session:
        async with session.begin():
            # Outbox rows without a corresponding Event indicate database corruption.
            orphan_outbox = await session.scalar(
                select(func.count())
                .select_from(Outbox)
                .outerjoin(Event, Event.id == Outbox.event_id)
                .where(Event.id.is_(None))
            )
            if orphan_outbox:
                raise RuntimeError(
                    f"Found {orphan_outbox} orphan Outbox rows; refusing Redis rebuild"
                )

            unknown_statuses = await session.execute(
                select(Event.status)
                .where(~Event.status.in_((*RECOVERABLE_STATUSES, "delivered")))
                .distinct()
            )
            unknown = unknown_statuses.scalars().all()
            if unknown:
                raise RuntimeError(
                    "Unknown Event statuses require manual review: " + ", ".join(unknown)
                )

            result = await session.execute(
                select(Event)
                .where(Event.status.in_(RECOVERABLE_STATUSES))
                .order_by(Event.created_at, Event.id)
                .with_for_update()
            )
            events = result.scalars().all()

            for event in events:
                is_deadletter = event.status == "deadletter"
                target_stream = DEAD_LETTER_STREAM if is_deadletter else settings.STREAM
                payload = _event_payload(event)
                if is_deadletter:
                    payload["error"] = event.last_error or "Previously dead-lettered"
                    payload["attempts"] = event.attempts

                outbox_result = await session.execute(
                    select(Outbox)
                    .where(Outbox.event_id == event.id)
                    .with_for_update()
                )
                outbox = outbox_result.scalar_one_or_none()
                if outbox is None:
                    outbox = Outbox(
                        id=f"obx_rebuild_{event.id}",
                        event_id=event.id,
                        project_id=event.project_id,
                        event_payload=payload,
                        stream_name=target_stream,
                        next_attempt_at=now,
                    )
                    session.add(outbox)
                    created_outbox += 1
                else:
                    outbox.event_payload = payload
                    outbox.stream_name = target_stream
                    outbox.next_attempt_at = now
                    outbox.published_at = None
                    outbox.locked_until = None
                    outbox.lock_token = None
                    outbox.last_error = None

                if not is_deadletter:
                    event.status = "queued"
                    event.next_attempt_at = now
                    event.processing_started_at = None
                    event.processing_owner = None
                    recovered_events += 1
                else:
                    recovered_deadletters += 1

    # The database transaction above is the recovery source of truth. If this
    # process stops during publication, rerun after confirming the streams remain
    # empty; published rows are already represented in Redis and must not be reset.
    await ensure_group()
    published_total = 0
    max_batches = 10000
    for _ in range(max_batches):
        published = await publish_batch()
        published_total += published
        if published == 0:
            break
    else:
        raise RuntimeError("Redis rebuild exceeded the maximum publication batch count")

    async with SessionLocal() as session:
        remaining = await session.scalar(
            select(func.count())
            .select_from(Outbox)
            .where(
                Outbox.published_at.is_(None),
                Outbox.stream_name.in_((settings.STREAM, DEAD_LETTER_STREAM)),
            )
        )

    if remaining:
        raise RuntimeError(
            f"Redis rebuild incomplete: {remaining} Outbox rows remain unpublished; "
            "inspect Redis connectivity and Outbox.last_error before retrying"
        )

    return {
        "status": "recovered",
        "requeued_events": recovered_events,
        "restored_deadletters": recovered_deadletters,
        "created_outbox_rows": created_outbox,
        "published_stream_entries": published_total,
        "streams": [settings.STREAM, DEAD_LETTER_STREAM],
        "delivery_semantics": "at-least-once; clients must deduplicate by event_id",
    }


async def _main() -> None:
    parser = argparse.ArgumentParser(
        description="Rebuild empty HAMYLION Redis Streams from PostgreSQL Event/Outbox"
    )
    parser.add_argument(
        "--confirm-redis-data-loss",
        action="store_true",
        help="explicitly confirm that Redis stream data loss has been verified",
    )
    args = parser.parse_args()
    result = await rebuild_redis_streams(confirmed=args.confirm_redis_data_loss)
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    asyncio.run(_main())
