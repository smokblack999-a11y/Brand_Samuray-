"use strict";

const { auditRevenueLeakage } = require("../revenue-recovery/audit");

const SOURCES = new Set(["whatsapp", "telegram", "instagram", "phone", "website", "walk_in", "other"]);
const SERVICE_TYPES = new Set(["detailing", "diagnostics", "maintenance", "repair", "tires", "bodywork", "wash", "other"]);
const ALLOWED_AUTO_LEAD_KEYS = new Set(["id", "createdAt", "firstResponseAt", "outcome", "source", "serviceType", "sourceRow"]);

function fail(message) {
  const error = new Error(message);
  error.code = "INVALID_METRIC";
  throw error;
}

function normalizeCategory(value, allowed, field) {
  const normalized = String(value == null || value === "" ? "other" : value).trim().toLowerCase();
  if (!allowed.has(normalized)) {
    fail(field + " must be one of: " + [...allowed].join(", "));
  }
  return normalized;
}

function coreLead(lead) {
  const { source, serviceType, ...base } = lead;
  return base;
}

function summarizeSegments(leads, field, allowed, currency, slaMinutes) {
  const groups = new Map();
  for (const lead of leads) {
    const key = normalizeCategory(lead[field], allowed, field);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(lead);
  }

  const result = {};
  for (const [key, items] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const report = auditRevenueLeakage({ currency, slaMinutes, leads: items.map(coreLead) });
    result[key] = {
      totalLeads: report.summary.totalLeads,
      recordedFirstResponses: report.summary.recordedFirstResponses,
      noRecordedFirstResponse: report.summary.noRecordedFirstResponse,
      responsesWithinSla: report.summary.responsesWithinSla,
      responsesAfterSla: report.summary.responsesAfterSla,
      slaCompliancePct: report.summary.slaCompliancePct,
      winRateByResponseGroup: {
        withinSla: report.outcomesByResponseGroup.withinSla.winRatePct,
        late: report.outcomesByResponseGroup.late.winRatePct,
        noRecordedResponse: report.outcomesByResponseGroup.noRecordedResponse.winRatePct
      }
    };
  }
  return result;
}

/**
 * Read-only vertical adapter for auto-service lead exports.
 * "won" must mean a completed/paid job; "lost" means not converted.
 */
function auditAutoService(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("JSON object is required");
  if (!Array.isArray(input.leads)) fail("leads must be an array");

  const leads = input.leads.map((lead, index) => {
    if (!lead || typeof lead !== "object" || Array.isArray(lead)) {
      fail("leads[" + index + "] must be an object");
    }
    if (Object.keys(lead).some((key) => !ALLOWED_AUTO_LEAD_KEYS.has(key))) {
      fail("leads[" + index + "] contains unsupported fields; use only approved pseudonymous audit fields");
    }
    return {
      ...lead,
      source: normalizeCategory(lead.source, SOURCES, "source"),
      serviceType: normalizeCategory(lead.serviceType, SERVICE_TYPES, "serviceType")
    };
  });

  const overall = auditRevenueLeakage({ ...input, leads: leads.map(coreLead) });
  return {
    schemaVersion: "samurai.auto-service.revenue-audit.v1",
    vertical: "auto_service",
    currency: overall.currency,
    slaMinutes: overall.slaMinutes,
    summary: overall.summary,
    outcomesByResponseGroup: overall.outcomesByResponseGroup,
    leakageReview: overall.leakageReview,
    breakdown: {
      bySource: summarizeSegments(leads, "source", SOURCES, overall.currency, overall.slaMinutes),
      byServiceType: summarizeSegments(leads, "serviceType", SERVICE_TYPES, overall.currency, overall.slaMinutes)
    },
    illustrativeScenario: overall.illustrativeScenario,
    limitations: [
      ...overall.limitations,
      "This V1 measures lead-response and conversion signals; it does not measure workshop capacity, job completion time, repeat visits, or verified turnover.",
      "Use 'won' only for completed/paid jobs and apply the same definition across the full reporting period."
    ]
  };
}

module.exports = { auditAutoService, SOURCES, SERVICE_TYPES };
