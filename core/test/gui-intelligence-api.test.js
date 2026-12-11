"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");

test("protected GUI audit endpoint returns deterministic findings", async (t) => {
  process.env.PORT = "0";
  process.env.CORE_API_KEY = "gui-audit-test-key";
  process.env.TELEGRAM_WEBHOOK_SECRET = "gui-audit-test-webhook-secret";

  const { server } = require("../server");
  if (!server.listening) await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const url = "http://127.0.0.1:" + server.address().port + "/api/gui/intelligence/audit";
  const body = {
    schemaVersion: "1.0",
    engine: "samurai-gui-intelligence",
    readOnly: true,
    elements: [
      { tag: "input", role: "textbox", name: "", hidden: false, evidence: [] },
      { tag: "button", role: "button", name: "Book a service", hidden: false, evidence: [] }
    ]
  };

  const unauthorized = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  assert.equal(unauthorized.status, 401);

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-API-Key": "gui-audit-test-key"
    },
    body: JSON.stringify(body)
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.audit.engine, "samurai-lead-interface-audit");
  assert.equal(payload.audit.issueCount, 1);
  assert.equal(payload.audit.issues[0].code, "unnamed-interactive-control");
  assert.equal(payload.audit.untrustedPageContent, true);
});
