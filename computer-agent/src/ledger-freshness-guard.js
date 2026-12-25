"use strict";

const { verifyCheckpoint } = require("./evidence-trust-store");

function fail(code) { throw Object.assign(new Error(code), { code }); }

function createLedgerFreshnessGuard({ trustStore, checkpointPublicKeyPem, checkpointKeyId, checkpointJson, authorityClient } = {}) {
  if (!trustStore || typeof trustStore.inspect !== "function") fail("LEDGER_FRESHNESS_TRUST_STORE_REQUIRED");
  const hasOfflineCheckpoint = typeof checkpointPublicKeyPem === "string" && !!checkpointPublicKeyPem.trim() &&
    typeof checkpointKeyId === "string" && !!checkpointKeyId.trim() &&
    typeof checkpointJson === "string" && !!checkpointJson.trim();
  if (!authorityClient && !hasOfflineCheckpoint) fail("LEDGER_FRESHNESS_CONFIG_INCOMPLETE");
  if (authorityClient && typeof authorityClient.fetchCurrent !== "function") fail("LEDGER_FRESHNESS_AUTHORITY_CLIENT_INVALID");
  let checkpoint = null;
  if (hasOfflineCheckpoint) {
    if (checkpointJson.length > 16384) fail("LEDGER_FRESHNESS_CONFIG_INCOMPLETE");
    try { checkpoint = JSON.parse(checkpointJson); }
    catch { fail("LEDGER_FRESHNESS_CHECKPOINT_JSON_INVALID"); }
    if (!checkpoint || typeof checkpoint !== "object" || Array.isArray(checkpoint) ||
        checkpoint.keyId !== checkpointKeyId) fail("LEDGER_FRESHNESS_CHECKPOINT_KEY_MISMATCH");
  } else if (!authorityClient) {
    fail("LEDGER_FRESHNESS_CONFIG_INCOMPLETE");
  }

  function assertCurrent(expectedDecisionHead) {
    const live = trustStore.inspect();
    if (!live || live.ok !== true || !Number.isSafeInteger(live.headSequence) ||
        !/^[a-f0-9]{64}$/.test(live.headHash || "")) fail("LEDGER_FRESHNESS_HEAD_UNAVAILABLE");
    const current = { sequence: live.headSequence, headHash: live.headHash };
    if (expectedDecisionHead && (
      expectedDecisionHead.sequence !== current.sequence ||
      expectedDecisionHead.hash !== current.headHash
    )) fail("LEDGER_FRESHNESS_DECISION_STALE");
    if (!checkpoint) fail("LEDGER_FRESHNESS_OFFLINE_CHECKPOINT_NOT_CONFIGURED");
    verifyCheckpoint(checkpoint, checkpointPublicKeyPem, current);
    return Object.freeze({ sequence: current.sequence, headHash: current.headHash, checkpointKeyId });
  }

  async function assertCurrentWithAuthority(expectedDecisionHead) {
    if (!authorityClient) return assertCurrent(expectedDecisionHead);
    const live = trustStore.inspect();
    if (!live || live.ok !== true || !Number.isSafeInteger(live.headSequence) ||
        !/^[a-f0-9]{64}$/.test(live.headHash || "")) fail("LEDGER_FRESHNESS_HEAD_UNAVAILABLE");
    const current = { sequence: live.headSequence, headHash: live.headHash };
    if (expectedDecisionHead && (expectedDecisionHead.sequence !== current.sequence ||
        expectedDecisionHead.hash !== current.headHash)) fail("LEDGER_FRESHNESS_DECISION_STALE");
    const anchored = await authorityClient.fetchCurrent(current);
    return Object.freeze({ sequence: current.sequence, headHash: current.headHash,
      authoritySequence: anchored.authoritySequence, authorityKeyId: anchored.keyId,
      authorityKeysetVersion: anchored.keysetVersion });
  }

  return Object.freeze({ assertCurrent, assertCurrentWithAuthority });
}

module.exports = { createLedgerFreshnessGuard };
