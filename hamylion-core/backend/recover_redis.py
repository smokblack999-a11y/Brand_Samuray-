import argparse
import asyncio
import hashlib
import json
import uuid
from datetime import datetime

from sqlalchemy import func, select, update

from app.config import settings
from app.db import SessionLocal
from app.models import Event, Outbox
from app.outbox import publish_batch
from app.queue import DEAD_LETTER_STREAM, ensure_group, redis_client


RECOVERABLE_STATUSES = ("queued", "queue_error", "processing", "dispatched", "deadletter")
ACTIVE_STATUSES = ("queued", "queue_error", "processing", "dispatched")


def _keys() -> dict[str, str]:
    suffix = hashlib.sha256(settings.STREAM.encode("utf-8")).hexdigest()[:16]
    prefix = f"hamylion:dr:redis-rebuild:v1:{suffix}"
    return {
        "stage_events": prefix + ":stage:events",
        "stage_deadletters": prefix + ":stage:deadletters",
        "inventory_events": prefix + ":inventory:events",
        "inventory_deadletters": prefix + ":inventory:deadletters",
        "complete": prefix + ":complete",
    }


def _event_payload(event: Event) -> dict:
    return {
        "id": event.id,
        "project_id": event.project_id,
        "type": event.event_type,
        "payload": event.payload,
    }


async def _stream_ids(stream_name: str) -> set[str]:
    entries = await redis_client.xrange(stream_name, min="-", max="+")
    found = set()
    for _message_id, fields in entries:
        event = json.loads(fields["event"])
        found.add(event["id"])
    return found


async def _verify_completed(marker: str, keys: dict[str, str]) -> dict:
    metadata = json.loads(marker)
    if metadata.get("version") != 1:
        raise RuntimeError("Unknown Redis rebuild completion marker version")
    if metadata.get("primary_stream") != settings.STREAM:
        raise RuntimeError("Redis rebuild marker belongs to a different primary stream")
    if metadata.get("deadletter_stream") != DEAD_LETTER_STREAM:
        raise RuntimeError("Redis rebuild marker belongs to a different dead-letter stream")

    expected_events = set(await redis_client.smembers(keys["inventory_events"]))
    expected_deadletters = set(await redis_client.smembers(keys["inventory_deadletters"]))
    if len(expected_events) != int(metadata.get("events", -1)):
        raise RuntimeError("Redis rebuild event inventory is missing or inconsistent")
    if len(expected_deadletters) != int(metadata.get("deadletters", -1)):
        raise RuntimeError("Redis rebuild dead-letter inventory is missing or inconsistent")
    actual_events = await _stream_ids(settings.STREAM) if expected_events else set()
    actual_deadletters = await _stream_ids(DEAD_LETTER_STREAM) if expected_deadletters else set()

    missing_events = expected_events - actual_events
    missing_deadletters = expected_deadletters - actual_deadletters
    if missing_events or missing_deadletters:
        raise RuntimeError(
            "Redis rebuild marker exists but inventory verification found missing entries; "
            "do not rerun automatically, investigate partial Redis data loss"
        )

    await ensure_group()
    return {
        "status": "already_recovered",
        "verified_events": len(expected_events),
        "verified_deadletters": len(expected_deadletters),
        "primary_stream": settings.STREAM,
        "deadletter_stream": DEAD_LETTER_STREAM,
    }


async def _assert_target_streams_absent() -> None:
    for stream_name in (settings.STREAM, DEAD_LETTER_STREAM):
        if await redis_client.exists(stream_name):
            raise RuntimeError(
                f"Target Redis stream {stream_name!r} already exists without a recovery marker; "
                "refusing to mix rebuilt entries with possibly surviving queue data"
            )


async def _prepare_database(keys: dict[str, str]) -> tuple[int, int, int]:
    now = datetime.utcnow()
    recovered_events = 0
    recovered_deadletters = 0
    created_outbox = 0
    event_ids: list[str] = []
    deadletter_ids: list[str] = []

    async with SessionLocal() as session:
        async with session.begin():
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

            unknown_result = await session.execute(
                select(Event.status)
                .where(~Event.status.in_((*RECOVERABLE_STATUSES, "delivered")))
                .distinct()
            )
            unknown = unknown_result.scalars().all()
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
                target_stream = keys["stage_deadletters"] if is_deadletter else keys["stage_events"]
                payload = _event_payload(event)
                if is_deadletter:
                    payload["error"] = event.last_error or "Previously dead-lettered"
                    payload["attempts"] = event.attempts
                    deadletter_ids.append(event.id)
                else:
                    event_ids.append(event.id)

                outbox_result = await session.execute(
                    select(Outbox)
                    .where(Outbox.event_id == event.id)
                    .with_for_update()
                )
                outbox = outbox_result.scalar_one_or_none()
                if outbox is None:
                    outbox = Outbox(
                        id=f"obx_{uuid.uuid4().hex}",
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
                    outbox.attempts = 0

                if is_deadletter:
                    recovered_deadletters += 1
                else:
                    event.status = "queued"
                    event.next_attempt_at = now
                    event.processing_started_at = None
                    event.processing_owner = None
                    recovered_events += 1

    # Inventory keys are private to this recovery workflow and are used to
    # verify that the final streams still contain every event after recovery.
    if event_ids:
        await redis_client.sadd(keys["inventory_events"], *event_ids)
    if deadletter_ids:
        await redis_client.sadd(keys["inventory_deadletters"], *deadletter_ids)

    return recovered_events, recovered_deadletters, created_outbox


async def rebuild_redis_streams(*, confirmed: bool = False) -> dict:
    """
    Rebuild lost Redis Streams using PostgreSQL Event/Outbox as the durable source.

    Recovery is staged and atomically switched into the live stream names. A
    rerun after an interrupted staging phase clears only private staging keys
    and rebuilds from PostgreSQL. Existing live streams are never overwritten.
    """
    if not confirmed:
        raise RuntimeError(
            "Explicit confirmation required: pass --confirm-redis-data-loss "
            "only after verifying Redis stream data loss"
        )

    await redis_client.ping()
    keys = _keys()
    marker = await redis_client.get(keys["complete"])
    if marker:
        return await _verify_completed(marker, keys)

    await _assert_target_streams_absent()

    # A previous interrupted attempt may have left only private staging keys.
    # The live streams are still absent and the completion marker is not set.
    await redis_client.delete(
        keys["stage_events"],
        keys["stage_deadletters"],
        keys["inventory_events"],
        keys["inventory_deadletters"],
    )

    recovered_events, recovered_deadletters, created_outbox = await _prepare_database(keys)

    max_batches = 10000
    published_total = 0
    for _ in range(max_batches):
        published = await publish_batch(stream_names=(keys["stage_events"], keys["stage_deadletters"]))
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
                Outbox.stream_name.in_((keys["stage_events"], keys["stage_deadletters"])),
            )
        )
    if remaining:
        raise RuntimeError(
            f"Redis staging incomplete: {remaining} Outbox rows remain unpublished; "
            "inspect Redis connectivity and Outbox.last_error before retrying"
        )

    # Restore canonical stream names before the atomic Redis switch. If the
    # process stops before the switch, a retry resets these rows to staging.
    async with SessionLocal() as session:
        async with session.begin():
            await session.execute(
                update(Outbox)
                .where(Outbox.stream_name == keys["stage_events"])
                .values(stream_name=settings.STREAM)
            )
            await session.execute(
                update(Outbox)
                .where(Outbox.stream_name == keys["stage_deadletters"])
                .values(stream_name=DEAD_LETTER_STREAM)
            )

    stage_events_count = await redis_client.xlen(keys["stage_events"])
    stage_deadletters_count = await redis_client.xlen(keys["stage_deadletters"])
    if stage_events_count != recovered_events:
        raise RuntimeError(
            f"Primary staging count mismatch: expected {recovered_events}, got {stage_events_count}"
        )
    if stage_deadletters_count != recovered_deadletters:
        raise RuntimeError(
            f"Dead-letter staging count mismatch: expected {recovered_deadletters}, got {stage_deadletters_count}"
        )

    # Move both streams and publish the completion marker atomically. The
    # target keys were verified absent above; Lua prevents a half-switched pair.
    metadata = json.dumps({
        "version": 1,
        "primary_stream": settings.STREAM,
        "deadletter_stream": DEAD_LETTER_STREAM,
        "events": recovered_events,
        "deadletters": recovered_deadletters,
        "completed_at": now_iso(),
    }, sort_keys=True, separators=(",", ":"))
    switch_script = """
    if redis.call('EXISTS', KEYS[3]) == 1 then
      return redis.error_reply('target primary stream already exists')
    end
    if redis.call('EXISTS', KEYS[4]) == 1 then
      return redis.error_reply('target dead-letter stream already exists')
    end
    if redis.call('EXISTS', KEYS[1]) == 1 then
      redis.call('RENAME', KEYS[1], KEYS[3])
    end
    if redis.call('EXISTS', KEYS[2]) == 1 then
      redis.call('RENAME', KEYS[2], KEYS[4])
    end
    redis.call('SET', KEYS[5], ARGV[1])
    return 1
    """
    await redis_client.eval(
        switch_script,
        5,
        keys["stage_events"],
        keys["stage_deadletters"],
        settings.STREAM,
        DEAD_LETTER_STREAM,
        keys["complete"],
        metadata,
    )
    await ensure_group()

    # Verify every expected event id is present after the atomic switch.
    result = await _verify_completed(metadata, keys)
    result.update({
        "status": "recovered",
        "requeued_events": recovered_events,
        "restored_deadletters": recovered_deadletters,
        "created_outbox_rows": created_outbox,
        "published_stream_entries": published_total,
        "delivery_semantics": "at-least-once; clients must deduplicate by event_id",
    })
    return result


def now_iso() -> str:
    return datetime.utcnow().isoformat(timespec="seconds") + "Z"


async def _main() -> None:
    parser = argparse.ArgumentParser(
        description="Rebuild lost HAMYLION Redis Streams from PostgreSQL Event/Outbox"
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
