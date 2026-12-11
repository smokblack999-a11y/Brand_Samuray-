"use strict";

const path = require("node:path");
const { createMailStore } = require("./sqlite-store");
const { inspectDomain } = require("./dns-engine");
const { assessSecurity } = require("./security-audit");
const { getMailCompatibility } = require("./compatibility");
const { createMailRouter } = require("./api");
const { seedKnownDomains, KNOWN_DOMAIN_SEEDS, UNRESOLVED_PROVIDER_NAMES } = require("./provider-registry");
const { listProviderReality, getProviderReality } = require("./provider-reality");
const {
  listProviderEligibility,
  getProviderEligibility
} = require("./provider-eligibility");

function createMailIntelligence(options = {}) {
  const filePath = options.filePath || process.env.MAIL_INTELLIGENCE_DB ||
    path.join(__dirname, "data", "mail-intelligence.sqlite");
  const store = createMailStore({ filePath });
  return Object.freeze({
    store,
    inspectDomain,
    createRouter: () => createMailRouter({ store, inspectDomain: options.inspectDomain || inspectDomain }),
    seedKnownDomains: () => seedKnownDomains(store),
    close: () => store.close()
  });
}

module.exports = {
  createMailIntelligence,
  createMailStore,
  createMailRouter,
  inspectDomain,
  assessSecurity,
  getMailCompatibility,
  seedKnownDomains,
  KNOWN_DOMAIN_SEEDS,
  UNRESOLVED_PROVIDER_NAMES,
  listProviderReality,
  getProviderReality,
  listProviderEligibility,
  getProviderEligibility
};
