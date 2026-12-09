"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getMailCompatibility } = require("../compatibility");

test("does not invent IMAP/SMTP support from a provider label", () => {
  const result = getMailCompatibility("comcast.net");
  assert.equal(result.provider, "Comcast");
  assert.equal(result.imap.status, "unknown");
  assert.equal(result.smtp.status, "unknown");
  assert.equal(result.activeProtocolProbe, false);
  assert.deepEqual(result.imap.evidence, []);
});
