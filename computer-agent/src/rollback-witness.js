"use strict";

const crypto = require("node:crypto");
const { canonical } = require("./evidence-trust-store");

const CHECKPOINT_SCHEMA = "samurai-x10-authority-checkpoint/v1";
const WITNESS_RECEIPT_SCHEMA = "samurai-x10-rollback-witness-receipt/v1";
const ZERO_HASH = "0".repeat(64);

function fail(code) { throw Object.assign(new Error(code), { code }); }
function validHash(value) { return typeof value === "string" && /^[a-f0-9]{64}$/.test(value); }
function validId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && value === value.trim();
}
function digest(value) {
  return crypto.createHash("sha256").update(canonical(value)).digest("hex");
}
function publicEd25519(pem, code) {
  let key;
  try { key = crypto.createPublicKey(pem); } catch { fail(code); }
  if (key.asymmetricKeyType !== "ed25519") fail(code);
  return key;
}
function privateEd25519(pem, code) {
  let key;
  try { key = crypto.createPrivateKey(pem); } catch { fail(code); }
  if (key.asymmetricKeyType !== "ed25519") fail(code);
  return key;
}
function verifyCheckpoint(checkpoint, checkpointHash, authorityPublicKey, expected) {
  const required = ["schema", "authorityId", "ledgerId", "authoritySequence", "previousCheckpointHash",
    "ledgerSequence", "ledgerHeadHash", "createdAt", "keyId", "signature"];
  if (!checkpoint || typeof checkpoint !== "object" || Array.isArray(checkpoint) ||
      Object.keys(checkpoint).length !== required.length || required.some(key => !Object.hasOwn(checkpoint, key)) ||
      checkpoint.schema !== CHECKPOINT_SCHEMA ||
      checkpoint.authorityId !== expected.authorityId ||
      checkpoint.ledgerId !== expected.ledgerId ||
      !Number.isSafeInteger(checkpoint.authoritySequence) || checkpoint.authoritySequence < 1 ||
      !Number.isSafeInteger(checkpoint.ledgerSequence) || checkpoint.ledgerSequence < 0 ||
      !validHash(checkpoint.previousCheckpointHash) || !validHash(checkpoint.ledgerHeadHash) ||
      typeof checkpoint.keyId !== "string" || !checkpoint.keyId.trim() ||
      typeof checkpoint.createdAt !== "string" || !Number.isFinite(Date.parse(checkpoint.createdAt)) ||
      typeof checkpoint.signature !== "string" || !/^[A-Za-z0-9_-]+$/.test(checkpoint.signature) ||
      !validHash(checkpointHash) || digest(checkpoint) !== checkpointHash) {
    fail("ROLLBACK_WITNESS_CHECKPOINT_INVALID");
  }
  const payload = {
    schema: checkpoint.schema,
    authorityId: checkpoint.authorityId,
    ledgerId: checkpoint.ledgerId,
    authoritySequence: checkpoint.authoritySequence,
    previousCheckpointHash: checkpoint.previousCheckpointHash,
    ledgerSequence: checkpoint.ledgerSequence,
    ledgerHeadHash: checkpoint.ledgerHeadHash,
    createdAt: checkpoint.createdAt,
    keyId: checkpoint.keyId
  };
  const signature = Buffer.from(checkpoint.signature, "base64url");
  if (signature.length !== 64 || signature.toString("base64url") !== checkpoint.signature ||
      !crypto.verify(null, Buffer.from(canonical(payload)), authorityPublicKey, signature)) {
    fail("ROLLBACK_WITNESS_CHECKPOINT_SIGNATURE_INVALID");
  }
}

function createRollbackWitness({
  witnessId, authorityId, ledgerId, authorityPublicKeyPem,
  witnessKeyId, witnessPrivateKeyPem, store, clock = Date.now
} = {}) {
  if (![witnessId, authorityId, ledgerId, witnessKeyId].every(validId) ||
      !store || !["getLatest", "appendIfCurrent"].every(name => typeof store[name] === "function")) {
    fail("ROLLBACK_WITNESS_CONFIG_INVALID");
  }
  const authorityPublicKey = publicEd25519(authorityPublicKeyPem, "ROLLBACK_WITNESS_AUTHORITY_KEY_INVALID");
  const witnessPrivateKey = privateEd25519(witnessPrivateKeyPem, "ROLLBACK_WITNESS_SIGNING_KEY_INVALID");
  const witnessPublicKey = crypto.createPublicKey(witnessPrivateKey);

  function verifyStoredRecord(record) {
    const receipt = record && record.receipt;
    const required = ["schema", "witnessId", "authorityId", "ledgerId", "witnessSequence",
      "authoritySequence", "ledgerSequence", "checkpointHash", "previousWitnessHash",
      "witnessedAt", "keyId", "signature", "witnessHash"];
    if (!record || typeof record !== "object" || !receipt || typeof receipt !== "object" ||
        Array.isArray(receipt) || Object.keys(receipt).length !== required.length ||
        required.some(key => !Object.hasOwn(receipt, key)) ||
        receipt.schema !== WITNESS_RECEIPT_SCHEMA || receipt.witnessId !== witnessId ||
        receipt.authorityId !== authorityId || receipt.ledgerId !== ledgerId ||
        !Number.isSafeInteger(receipt.witnessSequence) || receipt.witnessSequence < 1 ||
        !Number.isSafeInteger(receipt.authoritySequence) || receipt.authoritySequence < 1 ||
        !Number.isSafeInteger(receipt.ledgerSequence) || receipt.ledgerSequence < 0 ||
        !validHash(receipt.checkpointHash) || !validHash(receipt.previousWitnessHash) ||
        typeof receipt.witnessedAt !== "string" || !Number.isFinite(Date.parse(receipt.witnessedAt)) ||
        receipt.keyId !== witnessKeyId || typeof receipt.signature !== "string" ||
        !/^[A-Za-z0-9_-]+$/.test(receipt.signature) || !validHash(receipt.witnessHash) ||
        receipt.witnessSequence !== receipt.authoritySequence ||
        (receipt.witnessSequence === 1 ? receipt.previousWitnessHash !== ZERO_HASH :
          receipt.previousWitnessHash === ZERO_HASH) ||
        !validHash(record.checkpointHash) || record.checkpointHash !== receipt.checkpointHash) {
      fail("ROLLBACK_WITNESS_STORAGE_CORRUPT");
    }
    verifyCheckpoint(record.checkpoint, record.checkpointHash, authorityPublicKey, { authorityId, ledgerId });
    if (receipt.authoritySequence !== record.checkpoint.authoritySequence ||
        receipt.ledgerSequence !== record.checkpoint.ledgerSequence) {
      fail("ROLLBACK_WITNESS_STORAGE_CORRUPT");
    }
    const { signature, witnessHash, ...payload } = receipt;
    const signatureBytes = Buffer.from(signature, "base64url");
    if (signatureBytes.length !== 64 || signatureBytes.toString("base64url") !== signature ||
        !crypto.verify(null, Buffer.from(canonical(payload)), witnessPublicKey, signatureBytes) ||
        digest({ ...payload, signature }) !== witnessHash) {
      fail("ROLLBACK_WITNESS_STORAGE_CORRUPT");
    }
  }

  async function readCurrent() {
    const current = await store.getLatest(ledgerId);
    if (current) verifyStoredRecord(current);
    return current;
  }

  async function attest({ checkpoint, checkpointHash } = {}) {
    verifyCheckpoint(checkpoint, checkpointHash, authorityPublicKey, { authorityId, ledgerId });
    const current = await readCurrent();
    if (current) {
      const previous = current.checkpoint;
      if (checkpoint.authoritySequence < previous.authoritySequence ||
          checkpoint.ledgerSequence < previous.ledgerSequence) {
        fail("ROLLBACK_WITNESS_STALE_CHECKPOINT");
      }
      if (checkpoint.authoritySequence === previous.authoritySequence) {
        if (checkpointHash !== current.checkpointHash ||
            checkpoint.ledgerSequence !== previous.ledgerSequence ||
            checkpoint.ledgerHeadHash !== previous.ledgerHeadHash) {
          fail("ROLLBACK_WITNESS_SEQUENCE_CONFLICT");
        }
        return current.receipt;
      }
      if (checkpoint.authoritySequence !== previous.authoritySequence + 1 ||
          checkpoint.previousCheckpointHash !== current.checkpointHash ||
          checkpoint.ledgerSequence <= previous.ledgerSequence) {
        fail("ROLLBACK_WITNESS_CHAIN_GAP");
      }
    } else if (checkpoint.authoritySequence !== 1 ||
        checkpoint.previousCheckpointHash !== ZERO_HASH) {
      fail("ROLLBACK_WITNESS_BOOTSTRAP_REQUIRED");
    }

    const payload = {
      schema: WITNESS_RECEIPT_SCHEMA,
      witnessId,
      authorityId,
      ledgerId,
      witnessSequence: current ? current.receipt.witnessSequence + 1 : 1,
      authoritySequence: checkpoint.authoritySequence,
      ledgerSequence: checkpoint.ledgerSequence,
      checkpointHash,
      previousWitnessHash: current ? current.receipt.witnessHash : ZERO_HASH,
      witnessedAt: (() => {
        let now;
        try { now = Number(clock()); } catch { fail("ROLLBACK_WITNESS_CLOCK_INVALID"); }
        if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) {
          fail("ROLLBACK_WITNESS_CLOCK_INVALID");
        }
        return new Date(now).toISOString();
      })(),
      keyId: witnessKeyId
    };
    const signature = crypto.sign(null, Buffer.from(canonical(payload)), witnessPrivateKey).toString("base64url");
    const receiptPayload = Object.freeze({ ...payload, signature });
    const receipt = Object.freeze({ ...receiptPayload, witnessHash: digest(receiptPayload) });
    const result = await store.appendIfCurrent({
      ledgerId,
      expectedWitnessSequence: current ? current.receipt.witnessSequence : 0,
      checkpoint,
      checkpointHash,
      receipt
    });
    if (!result || result.ok !== true) fail("ROLLBACK_WITNESS_CONCURRENT_UPDATE");
    return receipt;
  }

  async function inspect() {
    const current = await readCurrent();
    return current ? Object.freeze({
      witnessId, authorityId, ledgerId,
      witnessSequence: current.receipt.witnessSequence,
      authoritySequence: current.checkpoint.authoritySequence,
      ledgerSequence: current.checkpoint.ledgerSequence,
      checkpointHash: current.checkpointHash,
      witnessHash: current.receipt.witnessHash
    }) : null;
  }

  return Object.freeze({ attest, inspect });
}

module.exports = {
  CHECKPOINT_SCHEMA,
  WITNESS_RECEIPT_SCHEMA,
  ZERO_HASH,
  createRollbackWitness
};
