"use strict";

const evidence = require("./provider-reality-evidence.json");
const { normalizeDomain } = require("./domain-normalizer");

const PROVIDERS_BY_DOMAIN = new Map(
  evidence.providers.map(provider => [provider.domain, provider])
);

function listProviderReality() {
  return evidence;
}

function getProviderReality(input) {
  return PROVIDERS_BY_DOMAIN.get(normalizeDomain(input)) || null;
}

module.exports = {
  listProviderReality,
  getProviderReality
};
