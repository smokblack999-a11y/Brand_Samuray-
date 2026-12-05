import uuid

from . import queue
from .config import settings


_ACQUIRE = """
local tm = redis.call('TIME')
local now_ms = tonumber(tm[1]) * 1000 + math.floor(tonumber(tm[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now_ms)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then
    return 0
end
redis.call('ZADD', KEYS[1], now_ms + tonumber(ARGV[3]), ARGV[2])
redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[3]) * 2)
return 1
"""

_RENEW = """
local tm = redis.call('TIME')
local now_ms = tonumber(tm[1]) * 1000 + math.floor(tonumber(tm[2]) / 1000)
local score = redis.call('ZSCORE', KEYS[1], ARGV[1])
if not score or tonumber(score) <= now_ms then
    redis.call('ZREM', KEYS[1], ARGV[1])
    return 0
end
redis.call('ZADD', KEYS[1], now_ms + tonumber(ARGV[2]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]) * 2)
return 1
"""

_RELEASE = "return redis.call('ZREM', KEYS[1], ARGV[1])"


def _key(project_id: str) -> str:
    return f"hamylion:ws:{project_id}:connections"


def _lease_ms() -> int:
    return settings.WEBSOCKET_CONNECTION_LEASE_SECONDS * 1000


async def acquire(project_id: str, connection_id: str | None = None) -> tuple[bool, str]:
    connection_id = connection_id or uuid.uuid4().hex
    result = await queue.redis_client.eval(
        _ACQUIRE,
        1,
        _key(project_id),
        settings.WEBSOCKET_MAX_CONNECTIONS_PER_PROJECT,
        connection_id,
        _lease_ms(),
    )
    return bool(result), connection_id


async def renew(project_id: str, connection_id: str) -> bool:
    result = await queue.redis_client.eval(
        _RENEW, 1, _key(project_id), connection_id, _lease_ms()
    )
    return bool(result)


async def release(project_id: str, connection_id: str) -> None:
    await queue.redis_client.eval(_RELEASE, 1, _key(project_id), connection_id)
