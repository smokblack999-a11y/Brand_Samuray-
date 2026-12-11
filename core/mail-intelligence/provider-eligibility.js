"use strict";

const evidence = require("./provider-reality-evidence.json");
const { normalizeDomain } = require("./domain-normalizer");

const DEFAULT_MAX_AGE_DAYS = 30;
const MAX_ALLOWED_AGE_DAYS = 365;

const DECISIONS = Object.freeze({
  closed_to_new_users: "CLOSED_TO_NEW_SIGNUPS",
  existing_account_required: "EXISTING_PROVIDER_ACCOUNT_REQUIRED",
  provider_customer_required: "QUALIFYING_PROVIDER_SUBSCRIPTION_REQUIRED",
  legacy_existing_only: "LEGACY_EXISTING_ADDRESSES_ONLY",
  discontinued: "SERVICE_DISCONTINUED",
  migration_deadline_passed: "MIGRATION_REVIEW_REQUIRED",
  open_signup_documented: "SIGNUP_PATH_DOCUMENTED_NOT_GUARANTEED",
  paid_signup_other_suffix: "PAID_SIGNUP_SUFFIX_UNCONFIRMED",
  unknown: "UNKNOWN"
});

function parseMaxAgeDays(value = DEFAULT_MAX_AGE_DAYS) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_ALLOWED_AGE_DAYS) {
    const error = new Error(`maxAgeDays must be an integer from 1 to ${MAX_ALLOWED_AGE_DAYS}`);
    error.code = "INVALID_MAX_AGE_DAYS";
    throw error;
  }
  return parsed;
}

function getFreshness(checkedAt, now, maxAgeDays) {
  const checked = new Date(String(checkedAt || "") + "T00:00:00.000Z");
  if (!checkedAt || !/^\d{4}-\d{2}-\d{2}$/.test(String(checkedAt)) ||
      Number.isNaN(checked.getTime()) || checked.toISOString().slice(0, 10) !== String(checkedAt)) {
    return { status: "UNKNOWN_DATE", ageDays: null, reviewRequired: true, recheckAfter: null };
  }

  const current = new Date(now);
  if (Number.isNaN(current.getTime())) throw new TypeError("now must be a valid date");
  const today = Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate());
  const checkedTime = checked.getTime();
  const ageDays = Math.floor((today - checkedTime) / 86400000);

  if (ageDays < 0) {
    return { status: "FUTURE_DATED", ageDays, reviewRequired: true, recheckAfter: null };
  }

  const recheck = new Date(checkedTime + maxAgeDays * 86400000).toISOString().slice(0, 10);
  return {
    status: ageDays <= maxAgeDays ? "FRESH" : "STALE",
    ageDays,
    reviewRequired: ageDays > maxAgeDays,
    recheckAfter: recheck
  };
}

function getProtocolReadiness(protocols = {}) {
  const imap = protocols.imap;
  const smtp = protocols.smtp;
  const usable = entry => Boolean(entry && entry.server && entry.status &&
    !String(entry.status).includes("not_documented"));
  if (usable(imap) && usable(smtp)) return "IMAP_AND_SMTP_SETTINGS_DOCUMENTED";
  const documented = entry => Boolean(entry && entry.status &&
    !String(entry.status).includes("not_documented"));
  if ([imap, smtp].some(entry => entry &&
      (String(entry.status || "").includes("host_unresolved") || (documented(entry) && !entry.server)))) {
    return "PROTOCOL_HOST_UNRESOLVED";
  }
  if (usable(imap) || usable(smtp)) return "PARTIAL_PROTOCOL_SETTINGS";
  return "PROTOCOL_SETTINGS_NOT_DOCUMENTED";
}

function evaluateProvider(provider, options = {}) {
  if (!provider || typeof provider.domain !== "string" || !provider.newMailbox) {
    throw new TypeError("provider evidence record is invalid");
  }
  const maxAgeDays = parseMaxAgeDays(options.maxAgeDays);
  const checkedAt = options.checkedAt || evidence.checkedAt;
  const freshness = getFreshness(checkedAt, options.now || new Date(), maxAgeDays);
  const rawStatus = provider.newMailbox.status || "unknown";
  const recognizedStatus = Object.prototype.hasOwnProperty.call(DECISIONS, rawStatus);

  return {
    domain: provider.domain,
    provider: provider.provider,
    country: provider.country || null,
    decision: DECISIONS[rawStatus] || "UNKNOWN",
    sourceStatus: Array.isArray(provider.sourceUrls) && provider.sourceUrls.length
      ? "SOURCE_URLS_RECORDED"
      : "NO_SOURCE_URLS",
    sourceAuthority: "NOT_NORMALIZED_PER_URL",
    sourceCount: Array.isArray(provider.sourceUrls) ? provider.sourceUrls.length : 0,
    sources: Array.isArray(provider.sourceUrls) ? provider.sourceUrls : [],
    evidenceDetail: provider.newMailbox.detail || null,
    snapshotCheckedAt: checkedAt || null,
    freshness,
    reviewRequired: freshness.reviewRequired || !recognizedStatus ||
      !Array.isArray(provider.sourceUrls) || provider.sourceUrls.length === 0,
    protocolReadiness: getProtocolReadiness(provider.protocols),
    protocols: provider.protocols || {},
    cost: provider.cost || {
      status: "NOT_STRUCTURED_IN_EVIDENCE",
      amount: null,
      currency: null,
      period: null
    },
    caveats: [
      "This is a provider-level evidence assessment, not confirmation that a specific mailbox or local-part is available.",
      "A documented signup path may require country eligibility, identity checks, an existing subscription, or provider approval.",
      "Published IMAP/SMTP settings are not a live connectivity or authentication test.",
      "Source URLs are recorded in the snapshot; individual source publication dates and per-URL authority are not normalized."
    ]
  };
}

function listProviderEligibility(options = {}) {
  const maxAgeDays = parseMaxAgeDays(options.maxAgeDays);
  return {
    schemaVersion: 1,
    evaluatedAt: (options.now ? new Date(options.now) : new Date()).toISOString(),
    snapshotCheckedAt: evidence.checkedAt,
    maxAgeDays,
    sourceListProvenance: evidence.sourceListProvenance || "unknown",
    count: evidence.providers.length,
    providers: evidence.providers.map(provider => evaluateProvider(provider, {
      ...options,
      maxAgeDays,
      checkedAt: evidence.checkedAt
    })),
    unresolvedNames: evidence.unresolvedNames || []
  };
}

function getProviderEligibility(input, options = {}) {
  const domain = normalizeDomain(input);
  const provider = evidence.providers.find(item => item.domain === domain);
  return provider ? evaluateProvider(provider, {
    ...options,
    checkedAt: evidence.checkedAt
  }) : null;
}

module.exports = {
  DEFAULT_MAX_AGE_DAYS,
  DECISIONS,
  parseMaxAgeDays,
  getFreshness,
  getProtocolReadiness,
  evaluateProvider,
  listProviderEligibility,
  getProviderEligibility
};
