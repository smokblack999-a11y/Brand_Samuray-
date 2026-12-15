"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateTask } = require("../src/policy");
const previousHosts = process.env.COMPUTER_AGENT_ALLOWED_HOSTS;
process.env.COMPUTER_AGENT_ALLOWED_HOSTS = "example.com,accounts.example.org";

test("accepts a basic HTTPS navigation task", () => {
  const task = validateTask({url:"https://example.com",steps:[{action:"read",target:"h1"}]});
  assert.equal(task.url,"https://example.com/");
  assert.deepEqual(task.allowedHosts,["example.com"]);
});

test("rejects non-HTTPS URLs", () => {
  assert.throws(() => validateTask({url:"http://example.com",steps:[{action:"read",target:"h1"}]}), /HTTPS_URL_REQUIRED/);
});

test("blocks betting and financial action clicks by target", () => {
  for (const target of ["button:has-text('Place bet')","button:has-text('Withdraw')","button:has-text('Ставка')"]) {
    assert.throws(() => validateTask({url:"https://example.com",steps:[{action:"click",target}]}), /READ_ONLY_ACTION_REQUIRED/);
  }
});

test("blocks password and OTP field automation", () => {
  assert.throws(() => validateTask({url:"https://example.com",steps:[{action:"fill",target:"input[name=otp]",value:"123456"}]}), /READ_ONLY_ACTION_REQUIRED/);
});

test("rejects unsupported actions", () => {
  assert.throws(() => validateTask({url:"https://example.com",steps:[{action:"submit"}]}), /READ_ONLY_ACTION_REQUIRED/);
});

test("allows explicit multi-site HTTPS scope", () => {
  const task = validateTask({url:"https://example.com",allowedHosts:["accounts.example.org"],steps:[{action:"navigate",value:"https://accounts.example.org/login"}]});
  assert.deepEqual(task.allowedHosts,["example.com","accounts.example.org"]);
});

test("rejects malformed host scope", () => {
  assert.throws(() => validateTask({url:"https://example.com",allowedHosts:["https://evil.com"],steps:[{action:"read",target:"h1"}]}), /INVALID_ALLOWED_HOST/);
});

test("requires HTTPS navigation URL", () => {
  assert.throws(() => validateTask({url:"https://example.com",steps:[{action:"navigate",value:"http://evil.com"}]}), /NAVIGATION_OUTSIDE_ALLOWED_HOSTS/);
});

process.on("exit", () => { if (previousHosts === undefined) delete process.env.COMPUTER_AGENT_ALLOWED_HOSTS; else process.env.COMPUTER_AGENT_ALLOWED_HOSTS = previousHosts; });
