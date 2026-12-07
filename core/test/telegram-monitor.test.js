"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createTelegramMonitor, encryptBuffer, decryptBuffer } = require("../telegram-monitor");

test("monitor AES-256-GCM payload round-trips and rejects tampering", () => {
  const key = Buffer.alloc(32, 7);
  const plaintext = Buffer.from("private message payload", "utf8");
  const encrypted = encryptBuffer(plaintext, key);
  assert.notDeepEqual(encrypted, plaintext);
  assert.equal(decryptBuffer(encrypted, key).toString("utf8"), plaintext.toString("utf8"));
  const tampered = Buffer.from(encrypted);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => decryptBuffer(tampered, key));
});

test("monitor captures only incoming private messages from the selected chat", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "samurai-monitor-"));
  let registeredHandler;
  let registeredBuilder;
  let removed = false;
  const fakeClient = {
    connected: true,
    async getMe() { return { id: 1 }; },
    async getEntity(id) { return { className: "User", id }; },
    addEventHandler(handler, builder) { registeredHandler = handler; registeredBuilder = builder; },
    removeEventHandler(handler, builder) {
      removed = handler === registeredHandler && builder === registeredBuilder;
    }
  };
  const monitor = createTelegramMonitor({ client: fakeClient, rootDir });
  try {
    const started = await monitor.start("12345");
    assert.equal(started.running, true);
    assert.equal(started.chatId, "12345");
    assert.ok(registeredHandler);
    assert.deepEqual(registeredBuilder.chats.length, 1);

    await registeredHandler({
      isPrivate: true,
      message: { id: 9, chatId: "12345", senderId: "77", message: "hello from selected chat", date: 1796650000, out: false }
    });
    await registeredHandler({
      isPrivate: true,
      message: { id: 10, chatId: "99999", message: "other chat", out: false }
    });
    await registeredHandler({
      isPrivate: false,
      message: { id: 11, chatId: "12345", message: "group chat", out: false }
    });
    await registeredHandler({
      isPrivate: true,
      message: { id: 12, chatId: "12345", message: "outgoing", out: true }
    });

    const events = await monitor.listEvents(50);
    assert.equal(events.length, 1);
    assert.equal(events[0].chatId, "12345");
    assert.equal(events[0].text, "hello from selected chat");

    const eventFile = (await fs.readdir(rootDir)).find((name) => name.endsWith(".evt"));
    const raw = await fs.readFile(path.join(rootDir, eventFile));
    assert.equal(raw.includes(Buffer.from("hello from selected chat")), false);

    const keyStat = await fs.stat(path.join(rootDir, "monitor.key"));
    assert.equal(keyStat.mode & 0o777, 0o600);

    const stopped = await monitor.stop();
    assert.equal(stopped.running, false);
    assert.equal(removed, true);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("monitor rejects non-numeric IDs and non-private entities", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "samurai-monitor-"));
  const fakeClient = {
    connected: true,
    async getMe() { return { id: 1 }; },
    async getEntity(id) { return { className: id === "group" ? "Chat" : "User" }; },
    addEventHandler() {},
    removeEventHandler() {}
  };
  const monitor = createTelegramMonitor({ client: fakeClient, rootDir });
  try {
    await assert.rejects(() => monitor.start("not-a-number"), /numeric private-chat ID/);
    await assert.rejects(() => monitor.start("123"), /private user dialog/);
    assert.equal(monitor.status().running, false);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});
