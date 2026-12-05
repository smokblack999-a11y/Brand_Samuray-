import hashlib
import hmac
import time
from fastapi import Header, HTTPException
from sqlalchemy import select
from .config import settings
from .db import SessionLocal
from .models import Project
from . import queue

def _hash_key(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()

async def ensure_bootstrap_project() -> None:
    if not settings.BOOTSTRAP_API_KEY:
        return
    async with SessionLocal() as session:
        result = await session.execute(select(Project).where(Project.id == "default-project"))
        if result.scalar_one_or_none() is None:
            session.add(Project(id="default-project", api_key_hash=_hash_key(settings.BOOTSTRAP_API_KEY)))
            await session.commit()

async def authenticate_api_key(value: str | None) -> str:
    if not value:
        raise HTTPException(status_code=401, detail="Missing API key")
    key_hash = _hash_key(value)
    async with SessionLocal() as session:
        result = await session.execute(select(Project).where(Project.api_key_hash == key_hash))
        project = result.scalar_one_or_none()
    if not project or not hmac.compare_digest(project.api_key_hash, key_hash):
        raise HTTPException(status_code=401, detail="Invalid API key")
    return project.id

async def enforce_project_rate_limit(project_id: str) -> None:
    key = f"hamylion:rate:{project_id}"
    # Atomic Redis token bucket: smooth refill avoids fixed-window boundary bursts.
    script = (
        "local capacity = tonumber(ARGV[1]); "
        + "local refill_per_ms = capacity / 60000; "
        + "local tm = redis.call('TIME'); "
        + "local now = tonumber(tm[1]) * 1000 + math.floor(tonumber(tm[2]) / 1000); "
        + "local state = redis.call('HMGET', KEYS[1], 'tokens', 'updated_ms'); "
        + "local tokens = tonumber(state[1]) or capacity; "
        + "local updated = tonumber(state[2]) or now; "
        + "tokens = math.min(capacity, tokens + math.max(0, now - updated) * refill_per_ms); "
        + "if tokens < 1 then "
        + "local retry = math.ceil((1 - tokens) / refill_per_ms / 1000); "
        + "redis.call('HSET', KEYS[1], 'tokens', tokens, 'updated_ms', now); "
        + "redis.call('PEXPIRE', KEYS[1], math.ceil(capacity / refill_per_ms * 2)); "
        + "return {0, retry}; "
        + "end; "
        + "tokens = tokens - 1; "
        + "redis.call('HSET', KEYS[1], 'tokens', tokens, 'updated_ms', now); "
        + "redis.call('PEXPIRE', KEYS[1], math.ceil(capacity / refill_per_ms * 2)); "
        + "return {1, 0}"
    )
    try:
        allowed, retry_after = await queue.redis_client.eval(
            script, 1, key, settings.PROJECT_RATE_LIMIT_PER_MINUTE
        )
    except Exception as exc:
        # Fail closed: API writes must not bypass abuse controls during Redis outages.
        raise HTTPException(status_code=503, detail="Rate limit service unavailable") from exc
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail="Project request rate limit exceeded",
            headers={"Retry-After": str(max(1, retry_after))},
        )


async def validate_api_key(x_api_key: str | None = Header(default=None)) -> str:
    project_id = await authenticate_api_key(x_api_key)
    await enforce_project_rate_limit(project_id)
    return project_id
