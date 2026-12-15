"use strict";

const crypto = require("node:crypto");

function verifyStep(step, result) {
  const issues = [];
  if (!step || step.status !== "SUCCEEDED") issues.push("STEP_NOT_SUCCEEDED");
  if (!result || typeof result !== "object" || result.ok !== true) issues.push("TOOL_RESULT_NOT_OK");
  if (step?.tool === "browser.read" && result?.postconditionVerified !== true) issues.push("BROWSER_POSTCONDITION_NOT_VERIFIED");
  const digest = crypto.createHash("sha256").update(JSON.stringify({
    tool: step?.tool || null,
    input: step?.input || {},
    result: result || null
  })).digest("hex");
  return {
    verdict: issues.length ? "FAIL" : "PASS",
    issues,
    evidenceHash: digest,
    verifiedAt: new Date().toISOString()
  };
}

function verifyTask(task) {
  const checks = (task.steps || []).map(step => verifyStep(step, step.result));
  const passed = task.steps.length > 0 && checks.every(check => check.verdict === "PASS");
  const receiptBody = {
    schema: "samurai-x10-proof/v1",
    taskId: task.id,
    goalHash: crypto.createHash("sha256").update(task.goal).digest("hex"),
    checks,
    decision: passed ? "VERIFIED" : "BLOCKED"
  };
  const proofHash = crypto.createHash("sha256").update(JSON.stringify(receiptBody)).digest("hex");
  return { ...receiptBody, proofHash };
}

module.exports = { verifyStep, verifyTask };
