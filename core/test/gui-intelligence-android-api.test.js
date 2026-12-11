"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");

test("protected Android GUI audit endpoint adapts read-only browser snapshots", async (t) => {
  process.env.PORT = "0";
  process.env.CORE_API_KEY = "android-gui-audit-test-key";
  process.env.TELEGRAM_WEBHOOK_SECRET = "android-gui-audit-test-webhook-secret";

  const { server } = require("../server");
  if (!server.listening) await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const url = "http://127.0.0.1:" + server.address().port + "/api/gui/intelligence/audit/android";
  const body = {
    ok: true,
    schemaVersion: "android-accessibility-1.0",
    source: "samurai-android-accessibility-service",
    readOnly: true,
    untrustedUiContent: true,
    capturedAt: 1796970000000,
    packageName: "com.android.chrome",
    nodeCount: 2,
    truncated: false,
    nodes: [
      {
        className: "android.widget.Button",
        role: "button",
        viewId: "booking.submit",
        text: "",
        contentDescription: "",
        textRedacted: false,
        password: false,
        editable: false,
        enabled: true,
        visibleToUser: true
      },
      {
        className: "android.widget.EditText",
        role: "textbox",
        viewId: "booking.email",
        text: "",
        contentDescription: "",
        textRedacted: true,
        password: false,
        editable: true,
        enabled: true,
        visibleToUser: true
      }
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
      "X-API-Key": "android-gui-audit-test-key"
    },
    body: JSON.stringify(body)
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.source.packageName, "com.android.chrome");
  assert.equal(payload.source.truncated, false);
  assert.equal(payload.audit.engine, "samurai-lead-interface-audit");
  assert.equal(payload.audit.issueCount, 2);
  assert.equal(payload.audit.issues[0].code, "unnamed-interactive-control");

  const rejected = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-API-Key": "android-gui-audit-test-key"
    },
    body: JSON.stringify({ ...body, packageName: "com.example.app" })
  });
  assert.equal(rejected.status, 400);
});
