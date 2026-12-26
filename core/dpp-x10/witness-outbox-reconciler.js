"use strict";

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function isReceipt(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/**
 * Runs one bounded outbox batch.
 *
 * Witness adapter contract:
 * - inspect({ event }) -> { state: "ABSENT" | "ANCHORED" | "CONFLICT" | "ROLLBACK_DETECTED", receipt? }
 * - attest({ event }) -> receipt
 * - verifyReceipt(receipt, { event }) -> boolean
 *
 * The adapter MUST verify the witness's cryptographic identity/signature and bind
 * the receipt to eventId, passportId, passportVersion and contentHash. This module
 * deliberately does not accept an unverified "success" boolean.
 */
function createWitnessOutboxReconciler({ store, witness } = {}) {
  if (!store || typeof store.claimWitnessEvents !== "function" ||
      typeof store.finishWitnessEvent !== "function") fail("DPP_WITNESS_STORE_CONTRACT_INVALID");
  if (!witness || typeof witness.inspect !== "function" ||
      typeof witness.attest !== "function" || typeof witness.verifyReceipt !== "function") {
    fail("DPP_WITNESS_CLIENT_CONTRACT_INVALID");
  }

  async function process(event) {
    const inspection = await witness.inspect({ event });
    if (!inspection || typeof inspection !== "object" || Array.isArray(inspection)) {
      return store.finishWitnessEvent({
        eventId: event.eventId, status: "CONFLICT", errorCode: "WITNESS_INSPECTION_INVALID"
      });
    }

    if (inspection.state === "ROLLBACK_DETECTED") {
      return store.finishWitnessEvent({
        eventId: event.eventId, status: "ROLLBACK_DETECTED", errorCode: "WITNESS_ROLLBACK_DETECTED"
      });
    }
    if (inspection.state === "CONFLICT") {
      return store.finishWitnessEvent({
        eventId: event.eventId, status: "CONFLICT", errorCode: "WITNESS_HISTORY_CONFLICT"
      });
    }

    let receipt;
    if (inspection.state === "ANCHORED") {
      receipt = inspection.receipt;
    } else if (inspection.state === "ABSENT") {
      receipt = await witness.attest({ event });
    } else {
      return store.finishWitnessEvent({
        eventId: event.eventId, status: "CONFLICT", errorCode: "WITNESS_INSPECTION_STATE_INVALID"
      });
    }

    if (!isReceipt(receipt)) {
      return store.finishWitnessEvent({
        eventId: event.eventId, status: "CONFLICT", errorCode: "WITNESS_RECEIPT_INVALID"
      });
    }
    let verified = false;
    try { verified = await witness.verifyReceipt(receipt, { event }); } catch { verified = false; }
    if (verified !== true) {
      return store.finishWitnessEvent({
        eventId: event.eventId, status: "CONFLICT", errorCode: "WITNESS_RECEIPT_UNVERIFIED"
      });
    }
    return store.finishWitnessEvent({ eventId: event.eventId, status: "ANCHORED", receipt });
  }

  async function reconcile({ limit = 20 } = {}) {
    const claimed = await store.claimWitnessEvents({ limit });
    const summary = { claimed: claimed.length, anchored: 0, pending: 0, conflict: 0, rollbackDetected: 0 };
    for (const event of claimed) {
      try {
        const updated = await process(event);
        if (updated !== true) {
          summary.pending += 1;
          continue;
        }
        const status = await store.getWitnessEvent(event.eventId);
        if (status?.status === "ANCHORED") summary.anchored += 1;
        else if (status?.status === "ROLLBACK_DETECTED") summary.rollbackDetected += 1;
        else if (status?.status === "CONFLICT") summary.conflict += 1;
        else summary.pending += 1;
      } catch (error) {
        const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,96}$/.test(error.code)
          ? error.code : "WITNESS_TEMPORARY_FAILURE";
        try {
          const updated = await store.finishWitnessEvent({
            eventId: event.eventId, status: "PENDING", errorCode: code
          });
          if (updated) summary.pending += 1;
        } catch {
          summary.pending += 1;
        }
      }
    }
    return Object.freeze(summary);
  }

  return Object.freeze({ reconcile });
}

module.exports = { createWitnessOutboxReconciler };
