"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { assessSecurity } = require("../security-audit");

test("reports presence and published DMARC policy without inventing a score", () => {
  const result = assessSecurity({
    spf: { status: "present", records: ["v=spf1 -all"] },
    dmarc: { status: "present", records: ["v=DMARC1; p=reject;"] },
    dkim: [{ selector: "s1", status: "present" }]
  });
  assert.equal(result.checks.spf.status, "detected");
  assert.equal(result.checks.dmarc.status, "reject");
  assert.equal(result.checks.dkim.status, "detected_for_supplied_selector");
  assert.equal(result.numericScore, null);
});

test("keeps absent and untested security signals distinct", () => {
  const result = assessSecurity({
    spf: { status: "absent", records: [] },
    dmarc: { status: "absent", records: [] },
    dkim: { status: "not_checked" }
  });
  assert.equal(result.checks.spf.status, "missing");
  assert.equal(result.checks.dmarc.status, "missing");
  assert.equal(result.checks.dkim.status, "unknown");
});
