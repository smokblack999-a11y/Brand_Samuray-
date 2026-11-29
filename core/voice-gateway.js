"use strict";

const crypto = require("crypto");

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function signJwt(payload, secret) {
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64url(JSON.stringify(payload));
  const unsigned = header + "." + body;
  const signature = crypto.createHmac("sha256", secret).update(unsigned).digest("base64url");
  return unsigned + "." + signature;
}

function verifyJwt(token, secret, nowSeconds) {
  if (typeof token !== "string" || token.length > 16384) throw new Error("INVALID_WEBHOOK_TOKEN");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("INVALID_WEBHOOK_TOKEN");
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch (_error) {
    throw new Error("INVALID_WEBHOOK_TOKEN");
  }
  if (header.alg !== "HS256" || header.typ !== "JWT") throw new Error("INVALID_WEBHOOK_ALGORITHM");
  const expected = crypto.createHmac("sha256", secret).update(parts[0] + "." + parts[1]).digest("base64url");
  if (!safeEqual(expected, parts[2])) throw new Error("INVALID_WEBHOOK_SIGNATURE");
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSeconds) throw new Error("WEBHOOK_TOKEN_EXPIRED");
  if (Number.isFinite(payload.nbf) && payload.nbf > nowSeconds + 30) throw new Error("WEBHOOK_TOKEN_NOT_ACTIVE");
  return payload;
}

function buildAccessToken({ apiKey, apiSecret, identity, roomName, ttlSeconds = 300, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (!apiKey || !apiSecret) throw new Error("LIVEKIT_NOT_CONFIGURED");
  if (!/^[A-Za-z0-9_.:@-]{1,128}$/.test(String(identity || ""))) throw new Error("INVALID_IDENTITY");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(roomName || ""))) throw new Error("INVALID_ROOM_NAME");
  const ttl = Math.max(60, Math.min(Number(ttlSeconds) || 300, 900));
  const exp = nowSeconds + ttl;
  const token = signJwt({
    iss: apiKey,
    sub: identity,
    nbf: nowSeconds - 5,
    exp,
    video: {
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true
    }
  }, apiSecret);
  return { token, expiresAt: new Date(exp * 1000).toISOString(), ttlSeconds: ttl };
}

function verifyWebhook({ rawBody, authorization, apiKey, apiSecret, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (!apiKey || !apiSecret) throw new Error("LIVEKIT_NOT_CONFIGURED");
  if (!Buffer.isBuffer(rawBody)) throw new Error("RAW_BODY_REQUIRED");
  const token = String(authorization || "").replace(/^Bearer\s+/i, "").trim();
  const claims = verifyJwt(token, apiSecret, nowSeconds);
  if (claims.iss !== apiKey) throw new Error("WEBHOOK_ISSUER_MISMATCH");
  const digest = crypto.createHash("sha256").update(rawBody).digest("hex");
  if (!safeEqual(digest, claims.sha256)) throw new Error("WEBHOOK_BODY_MISMATCH");
  return claims;
}

function createVoiceGateway({ express, env = process.env, logger = console, now = () => Date.now() } = {}) {
  if (!express || typeof express.Router !== "function") throw new Error("EXPRESS_REQUIRED");
  const router = express.Router();

  function apiKeyGuard(req, res, next) {
    const expected = String(env.CORE_API_KEY || "").trim();
    if (!expected) return res.status(503).json({ ok: false, error: "AUTH_NOT_CONFIGURED" });
    if (!safeEqual(expected, req.get("X-API-Key"))) return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    return next();
  }

  router.post("/token", apiKeyGuard, (req, res) => {
    const livekitUrl = String(env.LIVEKIT_URL || "").trim();
    const apiKey = String(env.LIVEKIT_API_KEY || "").trim();
    const apiSecret = String(env.LIVEKIT_API_SECRET || "").trim();
    if (!livekitUrl || !/^wss:\/\//i.test(livekitUrl) || !apiKey || !apiSecret) {
      return res.status(503).json({ ok: false, error: "LIVEKIT_NOT_CONFIGURED" });
    }
    try {
      const result = buildAccessToken({
        apiKey,
        apiSecret,
        identity: req.body && req.body.identity,
        roomName: req.body && req.body.roomName,
        ttlSeconds: env.LIVEKIT_TOKEN_TTL_SECONDS,
        nowSeconds: Math.floor(now() / 1000)
      });
      return res.status(200).json({ ok: true, url: livekitUrl, ...result });
    } catch (error) {
      const status = error.message === "INVALID_IDENTITY" || error.message === "INVALID_ROOM_NAME" ? 400 : 500;
      return res.status(status).json({ ok: false, error: error.message });
    }
  });

  router.post("/webhook", express.raw({ type: "application/webhook+json", limit: "1mb" }), (req, res) => {
    try {
      verifyWebhook({
        rawBody: req.body,
        authorization: req.get("Authorization"),
        apiKey: String(env.LIVEKIT_API_KEY || "").trim(),
        apiSecret: String(env.LIVEKIT_API_SECRET || "").trim(),
        nowSeconds: Math.floor(now() / 1000)
      });
    } catch (error) {
      const status = error.message === "LIVEKIT_NOT_CONFIGURED" ? 503 : 401;
      logger.warn(JSON.stringify({ event: "livekit_webhook_rejected", reason: error.message }));
      return res.status(status).json({ ok: false, error: status === 401 ? "INVALID_WEBHOOK" : error.message });
    }

    let event;
    try {
      event = JSON.parse(req.body.toString("utf8"));
    } catch (_error) {
      return res.status(400).json({ ok: false, error: "INVALID_WEBHOOK_JSON" });
    }
    if (!event || typeof event.event !== "string") {
      return res.status(400).json({ ok: false, error: "INVALID_WEBHOOK_EVENT" });
    }

    logger.info(JSON.stringify({ event: "livekit_webhook_received", eventType: event.event, room: event.room && event.room.name }));
    return res.status(200).json({ ok: true, received: true });
  });

  return router;
}

module.exports = { createVoiceGateway, buildAccessToken, verifyWebhook };
