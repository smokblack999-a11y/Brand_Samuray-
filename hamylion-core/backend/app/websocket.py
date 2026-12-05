import asyncio
import json
import time
import uuid
from collections import defaultdict

from fastapi import WebSocket

from . import queue
from .config import settings

_DELIVERY_CHANNEL = "hamylion:ws:deliver"


class ConnectionManager:
    def __init__(self):
        self.connections = defaultdict(set)
        self.lock = asyncio.Lock()

    async def connect(self, project_id: str, websocket: WebSocket, accepted: bool = False):
        if not accepted:
            await websocket.accept()
        async with self.lock:
            self.connections[project_id].add(websocket)

    async def disconnect(self, project_id: str, websocket: WebSocket):
        async with self.lock:
            self.connections[project_id].discard(websocket)
            if not self.connections[project_id]:
                self.connections.pop(project_id, None)

    async def broadcast_local(self, project_id: str, event: dict) -> int:
        async with self.lock:
            clients = list(self.connections.get(project_id, set()))
        delivered = 0
        for websocket in clients:
            try:
                await websocket.send_json(event)
                delivered += 1
            except Exception:
                await self.disconnect(project_id, websocket)
        return delivered

    async def broadcast(self, project_id: str, event: dict) -> int:
        """Publish from any process and wait for API processes to confirm socket sends."""
        request_id = uuid.uuid4().hex
        ack_channel = f"hamylion:ws:ack:{request_id}"
        pubsub = queue.redis_client.pubsub()
        try:
            await pubsub.subscribe(ack_channel)
            subscribe_deadline = time.monotonic() + 2
            subscribed = False
            while time.monotonic() < subscribe_deadline:
                message = await pubsub.get_message(ignore_subscribe_messages=False, timeout=0.25)
                if message and message.get("type") == "subscribe":
                    subscribed = True
                    break
            if not subscribed:
                raise TimeoutError("Redis WebSocket ACK subscription timed out")

            subscribers = await queue.redis_client.publish(
                _DELIVERY_CHANNEL,
                json.dumps({
                    "request_id": request_id,
                    "ack_channel": ack_channel,
                    "project_id": project_id,
                    "event": event,
                }, separators=(",", ":")),
            )
            if subscribers == 0:
                return 0

            responses = 0
            delivered = 0
            deadline = time.monotonic() + settings.WEBSOCKET_BROADCAST_ACK_TIMEOUT_SECONDS
            while responses < subscribers and time.monotonic() < deadline:
                remaining = max(0.05, deadline - time.monotonic())
                message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=remaining)
                if not message:
                    continue
                try:
                    acknowledgement = json.loads(message["data"])
                    if acknowledgement.get("request_id") != request_id:
                        continue
                    responses += 1
                    delivered += max(0, int(acknowledgement.get("delivered", 0)))
                except (KeyError, TypeError, ValueError, json.JSONDecodeError):
                    continue
            return delivered
        finally:
            try:
                await pubsub.unsubscribe(ack_channel)
            finally:
                await pubsub.aclose()


manager = ConnectionManager()
listener_ready = asyncio.Event()


async def websocket_pubsub_listener():
    """API-process listener; reconnects after Redis outages without killing the app."""
    while True:
        pubsub = queue.redis_client.pubsub()
        try:
            await pubsub.subscribe(_DELIVERY_CHANNEL)
            subscribed = False
            subscribe_deadline = time.monotonic() + 2
            while time.monotonic() < subscribe_deadline:
                confirmation = await pubsub.get_message(
                    ignore_subscribe_messages=False, timeout=0.25
                )
                if confirmation and confirmation.get("type") == "subscribe":
                    subscribed = True
                    break
            if not subscribed:
                raise TimeoutError("Redis delivery channel subscription timed out")
            listener_ready.set()
            while True:
                message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if not message:
                    continue
                request_id = None
                ack_channel = None
                delivered = 0
                try:
                    payload = json.loads(message["data"])
                    request_id = payload["request_id"]
                    ack_channel = payload["ack_channel"]
                    project_id = payload["project_id"]
                    event = payload["event"]
                    delivered = await manager.broadcast_local(project_id, event)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    delivered = 0
                finally:
                    if request_id and ack_channel:
                        await queue.redis_client.publish(
                            ack_channel,
                            json.dumps({"request_id": request_id, "delivered": delivered}),
                        )
        except asyncio.CancelledError:
            raise
        except Exception:
            await asyncio.sleep(1)
        finally:
            listener_ready.clear()
            await pubsub.aclose()
