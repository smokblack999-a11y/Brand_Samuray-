# Durable Computer Agent Job Store (P0)

The worker stores job metadata and results in an atomic JSON file configured by COMPUTER_AGENT_JOB_STORE (default computer-agent/data/jobs.json). Writes use a same-directory temporary file, fsync, and rename; directory fsync is best-effort. New files use mode 0600 and directories 0700.

On startup, persisted queued, running, or cancelling jobs become outcome_unknown. They are never automatically replayed because a remote operation may have reached its destination before process failure. Inspect external state before manually creating a replacement task.

## Limits

- Single-process local persistence only. Run exactly one worker per store file.
- No distributed locking or multi-host coordination.
- Browser state and in-flight network activity are not resumed.
- Retention, encryption at rest, backups, and network-level browser egress isolation remain separate work.
- Corrupt or unsupported store files fail closed; they are not silently recreated.
