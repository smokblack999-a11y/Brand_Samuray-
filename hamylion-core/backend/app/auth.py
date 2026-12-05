import hashlib
import hmac
import time
from fastapi import Header, HTTPException
from sqlalchemy import select
from .config import settings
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
    bucket = int(time.time() // 60)
    key = f"hamylion:rate:{project_id}:{bucket}"
    try:
        count = await queue.redis_client.eval(
            "local n = redis.call('INCR', KEYS[1]); "
            + "if n == 1 then redis.call('EXPIRE', KEYS[1], 70) end; "
            + "return n",
            1,
            key,
        )
    except Exception as exc:
        # Fail closed: API writes must not bypass abuse controls during Redis outages.
        raise HTTPException(status_code=503, detail="Rate limit service unavailable") from exc
    if count > settings.PROJECT_RATE_LIMIT_PER_MINUTE:
        raise HTTPException(status_code=429, detail="Project request rate limit exceeded")


async def validate_api_key(x_api_key: str | None = Header(default=None)) -> str:
    project_id = await authenticate_api_key(x_api_key)
    await enforce_project_rate_limit(project_id)
    return project_id
