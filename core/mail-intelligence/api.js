"use strict";

const express = require("express");
const { normalizeDomain } = require("./domain-normalizer");
const { inspectDomain } = require("./dns-engine");
const { assessSecurity } = require("./security-audit");
const { getMailCompatibility } = require("./compatibility");

function createMailRouter(options = {}) {
  if (!options.store) throw new Error("store is required");
  const store = options.store;
  const scan = options.inspectDomain || inspectDomain;
  const router = express.Router();

  router.get("/domains", (req, res) => {
    res.json({ ok: true, domains: store.listDomains(req.query.limit) });
  });

  router.post("/domains", (req, res) => {
    try {
      const domain = store.addDomain(req.body || {});
      return res.status(201).json({ ok: true, domain });
    } catch (error) {
      return res.status(400).json({ ok: false, error: { code: error.code || "INVALID_DOMAIN_RECORD", message: error.message } });
    }
  });

  router.get("/domains/:domain", (req, res) => {
    try {
      const domain = normalizeDomain(req.params.domain);
      const record = store.getDomain(domain);
      if (!record) return res.status(404).json({ ok: false, error: { code: "DOMAIN_NOT_FOUND" } });
      const latestScan = store.getLatestScan(domain);
      return res.json({ ok: true, domain: record, latestScan, securityAudit: latestScan ? assessSecurity(latestScan) : null, compatibility: getMailCompatibility(domain) });
    } catch (error) {
      return res.status(400).json({ ok: false, error: { code: error.code || "INVALID_DOMAIN", message: error.message } });
    }
  });

  router.post("/domains/:domain/scan", async (req, res) => {
    try {
      const domain = normalizeDomain(req.params.domain);
      if (!store.getDomain(domain)) return res.status(404).json({ ok: false, error: { code: "DOMAIN_NOT_FOUND" } });
      const result = await scan(domain, { dkimSelectors: req.body?.dkimSelectors });
      const saved = store.recordScan(domain, result);
      return res.json({ ok: true, domain: saved, scan: result, securityAudit: assessSecurity(result), compatibility: getMailCompatibility(domain) });
    } catch (error) {
      const status = error.code === "INVALID_DOMAIN" ? 400 : error.code === "DOMAIN_NOT_FOUND" ? 404 : 502;
      return res.status(status).json({ ok: false, error: { code: error.code || "SCAN_FAILED", message: error.message } });
    }
  });

  return router;
}

module.exports = { createMailRouter };
