"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { buildAccessToken, verifyWebhook } = require("./voice-gateway");

function decodePayload(token) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
}

function makeWebhook(body, apiKey, apiSecret, nowSeconds) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    iss: apiKey,
    nbf: nowSeconds - 1,
    exp: nowSeconds + 60,
    sha256: crypto.createHash("sha256").update(body).digest("hex")
  })).toString("base64url");
  const unsigned = header + "." + payload;
  const signature = crypto.createHmac("sha256", apiSecret).update(unsigned).digest("base64url");
  return unsigned + "." + signature;
}

test("issues a room-scoped token with bounded lifetime", () => {
  const result = buildAccessToken({
    apiKey: "LK_KEY",
    apiSecret: "LK_SECRET",
    identity: "customer-42",
    roomName: "order_42",
    ttlSeconds: 3600,
    nowSeconds: 1000
  });
  const claims = decodePayload(result.token);
  assert.equal(claims.iss, "LK_KEY");
  assert.equal(claims.sub, "customer-42");
  assert.equal(claims.exp, 1900);
  assert.equal(claims.video.room, "order_42");
  assert.equal(claims.video.roomJoin, true);
  assert.equal(result.ttlSeconds, 900);
});

test("rejects malformed participant identities and room names", () => {
  assert.throws(() => buildAccessToken({ apiKey: "k", apiSecret: "s", identity: "../admin", roomName: "room" }), /INVALID_IDENTITY/);
  assert.throws(() => buildAccessToken({ apiKey: "k", apiSecret: "s", identity: "user", roomName: "../room" }), /INVALID_ROOM_NAME/);
});

test("verifies LiveKit webhook signature and exact raw body", () => {
  const now = 2000;
  const body = Buffer.from(JSON.stringify({ event: "room_finished" }));
  const token = makeWebhook(body, "LK_KEY", "LK_SECRET", now);
  assert.equal(verifyWebhook({ rawBody: body, authorization: token, apiKey: "LK_KEY", apiSecret: "LK_SECRET", nowSeconds: now }).iss, "LK_KEY");
  assert.throws(() => verifyWebhook({ rawBody: Buffer.from("{}"), authorization: token, apiKey: "LK_KEY", apiSecret: "LK_SECRET", nowSeconds: now }), /WEBHOOK_BODY_MISMATCH/);
});

test("rejects expired and wrong-issuer webhook tokens", () => {
  const now = 3000;
  const body = Buffer.from("{}");
  const expired = makeWebhook(body, "LK_KEY", "LK_SECRET", now - 100);
  assert.throws(() => verifyWebhook({ rawBody: body, authorization: expired, apiKey: "LK_KEY", apiSecret: "LK_SECRET", nowSeconds: now }), /WEBHOOK_TOKEN_EXPIRED/);
  const wrongIssuer = makeWebhook(body, "OTHER", "LK_SECRET", now);
  assert.throws(() => verifyWebhook({ rawBody: body, authorization: wrongIssuer, apiKey: "LK_KEY", apiSecret: "LK_SECRET", nowSeconds: now }), /WEBHOOK_ISSUER_MISMATCH/);
});


function createGatewayHarness(env = {}, logger = { info() {}, warn() {} }) {
  const routes = new Map();
  const rawOptions = [];
  const express = {
    Router() {
      return {
        post(routePath, ...handlers) {
          routes.set(routePath, handlers);
          return this;
        }
      };
    },
    raw(options) {
      rawOptions.push(options);
      return (_req, _res, next) => next();
    }
  };
  const router = require("./voice-gateway").createVoiceGateway({ express, env, logger, now: () => 5000000 });
  return { router, routes, rawOptions };
}

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
}

test("token endpoint fails closed when CORE_API_KEY is not configured", () => {
  const harness = createGatewayHarness({});
  const handlers = harness.routes.get("/token");
  const req = { get: () => "anything" };
  const res = responseRecorder();
  let continued = false;
  handlers[0](req, res, () => { continued = true; });
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error, "AUTH_NOT_CONFIGURED");
  assert.equal(continued, false);
});

test("token endpoint rejects an incorrect API key before issuing a token", () => {
  const harness = createGatewayHarness({ CORE_API_KEY: "server-secret" });
  const handlers = harness.routes.get("/token");
  const req = { get: () => "wrong-secret" };
  const res = responseRecorder();
  let continued = false;
  handlers[0](req, res, () => { continued = true; });
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, "UNAUTHORIZED");
  assert.equal(continued, false);
});

test("token endpoint returns 503 until LiveKit server credentials are configured", () => {
  const harness = createGatewayHarness({ CORE_API_KEY: "server-secret" });
  const handlers = harness.routes.get("/token");
  const req = { get: (name) => name === "X-API-Key" ? "server-secret" : undefined, body: { identity: "client-1", roomName: "room_1" } };
  const res = responseRecorder();
  let continued = false;
  handlers[0](req, res, () => { continued = true; });
  assert.equal(continued, true);
  handlers[1](req, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error, "LIVEKIT_NOT_CONFIGURED");
});

test("token endpoint issues a short-lived token only after server authentication", () => {
  const harness = createGatewayHarness({
    CORE_API_KEY: "server-secret",
    LIVEKIT_URL: "wss://example.livekit.cloud",
    LIVEKIT_API_KEY: "LK_KEY",
    LIVEKIT_API_SECRET: "LK_SECRET"
  });
  const handlers = harness.routes.get("/token");
  const req = { get: (name) => name === "X-API-Key" ? "server-secret" : undefined, body: { identity: "client-1", roomName: "room_1" } };
  const res = responseRecorder();
  handlers[0](req, res, () => handlers[1](req, res));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.url, "wss://example.livekit.cloud");
  assert.equal(decodePayload(res.body.token).video.room, "room_1");
});

test("webhook route installs a raw JSON parser and accepts a valid signed event", () => {
  const logger = { info() {}, warn() {} };
  const harness = createGatewayHarness({ LIVEKIT_API_KEY: "LK_KEY", LIVEKIT_API_SECRET: "LK_SECRET" }, logger);
  assert.deepEqual(harness.rawOptions[0], { type: "application/webhook+json", limit: "1mb" });
  const handlers = harness.routes.get("/webhook");
  const body = Buffer.from(JSON.stringify({ event: "room_finished" }));
  const req = { body, get: (name) => name === "Authorization" ? makeWebhook(body, "LK_KEY", "LK_SECRET", 5000) : undefined };
  const res = responseRecorder();
  handlers[1](req, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, received: true });
});


test("real Express middleware preserves the signed LiveKit webhook raw body", async (t) => {
  const express = require("express");
  const app = express();
  app.use(express.json({ limit: "16mb" }));
  app.use("/api/voice", require("./voice-gateway").createVoiceGateway({
    express,
    env: { LIVEKIT_API_KEY: "LK_KEY", LIVEKIT_API_SECRET: "LK_SECRET" },
    logger: { info() {}, warn() {} },
    now: () => 5000000
  }));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const body = Buffer.from(JSON.stringify({ event: "room_finished" }));
  const authorization = makeWebhook(body, "LK_KEY", "LK_SECRET", 5000);
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/voice/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/webhook+json",
      Authorization: authorization
    },
    body
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, received: true });
});


test("webhook route reports malformed signed JSON as a client error", () => {
  const harness = createGatewayHarness({
    LIVEKIT_API_KEY: "LK_KEY",
    LIVEKIT_API_SECRET: "LK_SECRET"
  });
  const handlers = harness.routes.get("/webhook");
  const body = Buffer.from("{");
  const req = {
    body,
    get: (name) => name === "Authorization"
      ? makeWebhook(body, "LK_KEY", "LK_SECRET", 5000)
      : undefined
  };
  const res = responseRecorder();

  handlers[1](req, res);

  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, { ok: false, error: "INVALID_WEBHOOK_JSON" });
});
