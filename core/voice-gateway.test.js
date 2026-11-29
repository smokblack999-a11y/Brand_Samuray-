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
