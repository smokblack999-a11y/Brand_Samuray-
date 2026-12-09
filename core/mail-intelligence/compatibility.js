"use strict";

const { normalizeDomain } = require("./domain-normalizer");
const { findProvider } = require("./provider-registry");

function getMailCompatibility(input) {
  const domain = normalizeDomain(input);
  const provider = findProvider(domain);
  return {
    domain,
    provider: provider?.provider || null,
    countryHint: provider?.country || null,
    imap: { status: "unknown", evidence: [] },
    smtp: { status: "unknown", evidence: [] },
    pop3: { status: "unknown", evidence: [] },
    reason: "Protocol support has not been confirmed from current provider documentation.",
    activeProtocolProbe: false
  };
}

module.exports = { getMailCompatibility };
