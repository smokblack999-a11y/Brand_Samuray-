# HAMYLION Redis Disaster Recovery v1

## Goal

Rebuild the primary Redis Stream and dead-letter Stream after confirmed Redis data loss, using PostgreSQL Events and the transactional Outbox as the durable source of truth.

This is an operator-triggered reconstruction procedure. It does not back up Redis AOF, and it does not attempt to merge recovered data into a partially surviving live queue.

## Recovery behavior

The command:

- Requires the explicit \`--confirm-redis-data-loss\` flag.
- Pings Redis and refuses if either target live Stream key already exists without a completion marker. This avoids mixing recovered messages with surviving queue data.
- Refuses orphan Outbox rows and unknown Event statuses.
- Excludes \`delivered\` Events from replay.
- Requeues \`queued\`, \`queue_error\`, \`processing\` and \`dispatched\` Events from PostgreSQL.
- Reconstructs \`deadletter\` Events into the dead-letter Stream without returning them to the worker queue.
- Recreates a missing Outbox row for a recoverable Event.
- Uses private staging Stream keys, publishes only Outbox rows assigned to those staging keys, verifies counts, then atomically renames both staging Streams and writes a completion marker in one Redis Lua operation.
- Stores an inventory of Event IDs and verifies the completed Streams on subsequent invocations.
- Does not call \`FLUSHDB\`, delete live Streams, drop PostgreSQL databases, or delete Event records.

If the process stops before the atomic switch, the live Streams remain absent. A rerun clears only its private staging keys and reconstructs staging from PostgreSQL. If the completion marker exists, a rerun verifies the inventory and does not republish. If a marker exists but entries are missing, the script stops for manual investigation.

## Operator procedure

Run from \`hamylion-core/\` with the normal \`.env\` configured.

1. Confirm Redis data loss from monitoring/incident evidence. Do not use this command for a normal Redis restart or a partial queue incident.
2. Stop the worker so it cannot consume or publish while the reconstruction is running:

\`\`\`sh
docker compose stop worker
\`\`\`

3. Confirm the configured primary and dead-letter Redis Stream keys are absent. For the default stream name:

\`\`\`sh
docker compose exec redis sh -lc 'redis-cli -a "$REDIS_PASSWORD" EXISTS hamylion.events'
docker compose exec redis sh -lc 'redis-cli -a "$REDIS_PASSWORD" EXISTS hamylion.events.deadletter'
\`\`\`

Both commands must return \`0\`. If either key exists, stop and investigate; do not delete it to force recovery.

4. Run the explicit reconstruction command:

\`\`\`sh
docker compose run --rm --no-deps worker python recover_redis.py --confirm-redis-data-loss
\`\`\`

5. Confirm the JSON result has \`"status": "recovered"\` (or \`"already_recovered"\` after a verified repeat) and that the counts match the incident's expected pending/dead-letter records.
6. Restart the worker:

\`\`\`sh
docker compose start worker
\`\`\`

For a custom \`HAMYLION_STREAM\`, use that exact stream name and its \`.deadletter\` companion in the Redis key checks.

## Delivery semantics and limits

- **At-least-once.** This is not exactly-once delivery. A client may observe a duplicate WebSocket event across a crash/recovery boundary. Clients should deduplicate by \`event_id\`.
- Event retry counters are preserved; the retry budget is not reset by Redis recovery. Outbox publication-attempt counters are reset for the reconstruction.
- Events already marked \`delivered\` are not replayed. Dead-letter Events remain dead-lettered.
- The procedure assumes PostgreSQL is intact and its Event/Outbox transaction history is authoritative.
- It does not recover Redis-only state unrelated to Event/Outbox, nor Redis consumer-local ephemeral state beyond recreating the worker group.
- Redis AOF persistence, off-host Redis backups, automatic loss detection, alerting and scheduled recovery drills remain separate operational work.
- Do not start the Worker until the recovery command has completed successfully and the operator has reviewed its result.

## CI verification

The Redis recovery integration suite uses isolated PostgreSQL and Redis services. It covers:
- rebuilding queued, dispatched, processing and dead-letter Events from PostgreSQL;
- excluding delivered Events;
- repairing a missing Outbox row;
- refusing a non-empty live Stream;
- refusing to run without explicit confirmation;
- verifying that a completed recovery inventory still exists;
- refusing orphan Outbox rows;
- restarting after an interrupted staging phase without touching live Stream keys.

A passing CI run proves the tested reconstruction behavior in an isolated environment. It does not prove production Redis persistence, host-level disaster recovery or RPO/RTO.


## Verified CI evidence

The reconstruction workflow passed in [GitHub Actions run 47576956435](https://github.com/smokblack999-a11y/Brand_Samuray-/actions/runs/47576956435), on implementation commit \`4195a2793347aa6f42c24f3121ee253d9db7195a\`.

- Static validation: PASS.
- PostgreSQL 16 + Redis 7 integration suite: **19 passed, 0 failed**.
- PostgreSQL backup/restore job: PASS.
- Full Compose build/startup, migration completion and API health: PASS.
- The recovery tests use isolated CI PostgreSQL and Redis services. No production data or user volumes were touched.

This evidence validates the tested reconstruction code path. It does not establish Redis AOF backup, off-host recovery, production RPO/RTO or behavior under multi-node/host failure.
