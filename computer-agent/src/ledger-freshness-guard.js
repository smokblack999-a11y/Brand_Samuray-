"use strict";

const { verifyCheckpoint } = require("./evidence-trust-store");

function fail(code) { throw Object.assign(new Error(code), { code }); }

function createLedgerFreshnessGuard({ trustStore, checkpointPublicKeyPem, checkpointKeyId, checkpointJson } = {}) {
  if (!trustStore || typeof trustStore.inspect !== "function") fail("LEDGER_FRESHNESS_TRUST_STORE_REQUIRED");
  if (typeof checkpointPublicKeyPem !== "string" || !checkpointPublicKeyPem.trim() ||
      typeof checkpointKeyId !== "string" || !checkpointKeyId.trim() ||
      typeof checkpointJson !== "string" || !checkpointJson.trim() || checkpointJson.length > 16384) {
    fail("LEDGER_FRESHNESS_CONFIG_INCOMPLETE");
  }
  let checkpoint;
  try { checkpoint = JSON.parse(checkpointJson); }
  catch { fail("LEDGER_FRESHNESS_CHECKPOINT_JSON_INVALID"); }
  if (!checkpoint || typeof checkpoint !== "object" || Array.isArray(checkpoint) ||
      checkpoint.keyId !== checkpointKeyId) fail("LEDGER_FRESHNESS_CHECKPOINT_KEY_MISMATCH");

  function assertCurrent(expectedDecisionHead) {
    const live = trustStore.inspect();
    if (!live || live.ok !== true || !Number.isSafeInteger(live.headSequence) ||
        !/^[a-f0-9]{64}$/.test(live.headHash || "")) fail("LEDGER_FRESHNESS_HEAD_UNAVAILABLE");
    const current = { sequence: live.headSequence, headHash: live.headHash };
    if (expectedDecisionHead && (
      expectedDecisionHead.sequence !== current.sequence ||
      expectedDecisionHead.hash !== current.headHash
    )) fail("LEDGER_FRESHNESS_DECISION_STALE");
    verifyCheckpoint(checkpoint, checkpointPublicKeyPem, current);
    return Object.freeze({ sequence: current.sequence, headHash: current.headHash, checkpointKeyId });
  }

  return Object.freeze({ assertCurrent });
}

module.exports = { createLedgerFreshnessGuard };
