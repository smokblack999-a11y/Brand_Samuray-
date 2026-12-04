"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("standalone Telegram Core uses the teleproto MTProto contract", () => {
  const { TelegramClient, Api } = require("teleproto");
  const { StringSession } = require("teleproto/sessions");

  assert.equal(typeof TelegramClient, "function");
  assert.equal(typeof StringSession, "function");
  assert.equal(typeof Api?.auth?.LogOut, "function");

  for (const method of [
    "connect",
    "disconnect",
    "checkAuthorization",
    "sendCode",
    "signInUser",
    "signInWithPassword",
    "logOut",
    "signInWithPassword",
    "getMe",
    "getDialogs",
    "getMessages",
    "sendMessage",
    "sendFile",
    "invoke"
  ]) {
    assert.equal(
      typeof TelegramClient.prototype[method],
      "function",
      `TelegramClient.${method} must exist`
    );
  }

  const session = new StringSession("");
  assert.equal(typeof session.save, "function");
  assert.equal(session.save(), "");
});
