"use strict";

const express = require("express");

function createCheckpointAuthorityRouter({ authority, keyset, publishAuth } = {}) {
  if (!authority || typeof authority.getCurrent !== "function" || typeof authority.getHistory !== "function" ||
      typeof authority.publish !== "function" || !keyset ||
      typeof publishAuth !== "function") {
    throw Object.assign(new Error("CHECKPOINT_AUTHORITY_HTTP_CONFIG_INVALID"), { code: "CHECKPOINT_AUTHORITY_HTTP_CONFIG_INVALID" });
  }
  const router = express.Router();

  router.get("/v1/keys", (_req, res) => res.json(keyset));

  router.get("/v1/checkpoints/current", (req, res) => {
    try {
      const result = authority.getCurrent({
        ledgerId: req.query.ledgerId,
        nonce: req.query.nonce
      });
      return res.json(result);
    } catch (error) {
      const status = error.code === "CHECKPOINT_AUTHORITY_CHECKPOINT_NOT_FOUND" ? 404 : 400;
      return res.status(status).json({ ok: false, error: error.code || "CHECKPOINT_AUTHORITY_REQUEST_INVALID" });
    }
  });

  router.get("/v1/checkpoints/history", (req, res) => {
    try {
      return res.json(authority.getHistory({ ledgerId: req.query.ledgerId, nonce: req.query.nonce }));
    } catch (error) {
      const status = error.code === "CHECKPOINT_AUTHORITY_HISTORY_LIMIT" ? 413 : 400;
      return res.status(status).json({ ok: false, error: error.code || "CHECKPOINT_AUTHORITY_HISTORY_FAILED" });
    }
  });

  router.post("/v1/checkpoints", publishAuth, (req, res) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
        Object.keys(req.body).length !== 3 ||
        !Object.hasOwn(req.body, "ledgerId") ||
        !Object.hasOwn(req.body, "ledgerSequence") ||
        !Object.hasOwn(req.body, "ledgerHeadHash")) {
      return res.status(400).json({ ok: false, error: "CHECKPOINT_AUTHORITY_PUBLISH_SCHEMA_INVALID" });
    }
    try {
      return res.status(201).json({ ok: true, ...authority.publish(req.body) });
    } catch (error) {
      const status = error.code === "CHECKPOINT_AUTHORITY_CONCURRENT_UPDATE" ? 409 :
        error.code === "CHECKPOINT_AUTHORITY_ROLLBACK_REJECTED" ||
        error.code === "CHECKPOINT_AUTHORITY_SEQUENCE_CONFLICT" ? 409 : 422;
      return res.status(status).json({ ok: false, error: error.code || "CHECKPOINT_AUTHORITY_PUBLISH_FAILED" });
    }
  });

  return router;
}

module.exports = { createCheckpointAuthorityRouter };
