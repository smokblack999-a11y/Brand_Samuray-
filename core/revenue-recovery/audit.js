"use strict";

const MAX_LEADS = 10000;
const MAX_CSV_BYTES = 5 * 1024 * 1024;
const OUTCOMES = new Set(["open", "won", "lost"]);
const REQUIRED_CSV_COLUMNS = ["lead_id", "created_at", "first_response_at", "outcome"];
const ALLOWED_CSV_COLUMNS = new Set([...REQUIRED_CSV_COLUMNS, "source", "service_type"]);
const CURRENCY_CODES = new Set(Intl.supportedValuesOf("currency"));
const ALLOWED_INPUT_KEYS = new Set(["currency", "slaMinutes", "assumptions", "leads", "csv"]);
const ALLOWED_LEAD_KEYS = new Set(["id", "createdAt", "firstResponseAt", "outcome", "sourceRow"]);
const ALLOWED_ASSUMPTION_KEYS = new Set(["grossProfitPerWin", "recoveryRatePct", "pilotFee", "operatingCost", "measurementDays"]);

function fail(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  throw error;
}

function finiteNumber(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    fail("INVALID_METRIC", field + " must be a JSON number between " + min + " and " + max);
  }
  return value;
}

function parseTimestamp(value, field, { optional = false } = {}) {
  if ((value === null || value === undefined || String(value).trim() === "") && optional) return null;
  const text = String(value || "").trim();
  // Require a strict RFC 3339 timestamp with seconds and an explicit timezone.
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/i);
  if (!match) {
    fail("INVALID_METRIC", field + " must be an ISO timestamp with seconds and timezone, e.g. 2026-10-01T09:30:00Z");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const daysInMonth = [31, ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1] || hour > 23 || minute > 59 || second > 59) {
    fail("INVALID_METRIC", field + " contains an out-of-range date or time component");
  }
  const zone = match[7];
  if (zone.toUpperCase() !== "Z") {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) {
      fail("INVALID_METRIC", field + " contains an invalid timezone offset");
    }
  }
  const valueMs = Date.parse(text);
  if (!Number.isFinite(valueMs)) fail("INVALID_METRIC", field + " is not a valid timestamp");
  return valueMs;
}

function parseCsvRecords(csv) {
  if (typeof csv !== "string") fail("INVALID_CSV", "csv must be a string");
  if (Buffer.byteLength(csv, "utf8") > MAX_CSV_BYTES) fail("CSV_TOO_LARGE", "CSV exceeds the 5 MiB limit", 413);

  const input = csv.charCodeAt(0) === 0xFEFF ? csv.slice(1) : csv;
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (closedQuote && ch !== "," && ch !== "\r" && ch !== "\n" && ch !== " " && ch !== "\t") {
      fail("INVALID_CSV", "Unexpected character after a quoted CSV field");
    }
    if (ch === '"') {
      if (field.length !== 0 || closedQuote) fail("INVALID_CSV", "Unexpected quote in CSV field");
      quoted = true;
      continue;
    }
    if (ch === ",") {
      row.push(field.trim());
      field = "";
      closedQuote = false;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) rows.push(row);
      if (rows.length > MAX_LEADS + 1) fail("TOO_MANY_LEADS", "CSV may contain at most " + MAX_LEADS + " data rows", 413);
      row = [];
      field = "";
      closedQuote = false;
      continue;
    }
    if (closedQuote && (ch === " " || ch === "\t")) continue;
    field += ch;
  }

  if (quoted) fail("INVALID_CSV", "CSV contains an unterminated quoted field");
  row.push(field.trim());
  if (row.some((cell) => cell !== "")) rows.push(row);
  if (rows.length > MAX_LEADS + 1) fail("TOO_MANY_LEADS", "CSV may contain at most " + MAX_LEADS + " data rows", 413);
  return rows;
}

function parseCsvLeads(csv, options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)
      || Object.keys(options).some((key) => key !== "includeSegments")
      || (options.includeSegments !== undefined && typeof options.includeSegments !== "boolean")) {
    fail("INVALID_CSV", "Invalid CSV parser options");
  }
  const includeSegments = options.includeSegments === true;
  const rows = parseCsvRecords(csv);
  if (rows.length < 2) fail("INVALID_CSV", "CSV must contain a header and at least one data row");
  const headers = rows[0].map((header) => header.trim().toLowerCase());
  if (new Set(headers).size !== headers.length) fail("INVALID_CSV", "CSV contains duplicate column names");
  const missing = REQUIRED_CSV_COLUMNS.filter((column) => !headers.includes(column));
  if (missing.length) fail("INVALID_CSV", "CSV is missing required columns: " + missing.join(", "));
  if (headers.some((column) => !ALLOWED_CSV_COLUMNS.has(column))) {
    fail("INVALID_CSV", "CSV contains unsupported columns; remove personal or unused fields");
  }

  const index = Object.fromEntries(headers.map((header, i) => [header, i]));
  return rows.slice(1).map((values, i) => {
    if (values.length !== headers.length) {
      fail("INVALID_CSV", "CSV row " + (i + 2) + " has " + values.length + " fields; expected " + headers.length);
    }
    const lead = {
      id: values[index.lead_id] || "",
      createdAt: values[index.created_at] || "",
      firstResponseAt: values[index.first_response_at] || null,
      outcome: values[index.outcome] || "",
      sourceRow: i + 2
    };
    if (includeSegments) {
      lead.source = index.source === undefined ? "other" : (values[index.source] || "other");
      lead.serviceType = index.service_type === undefined ? "other" : (values[index.service_type] || "other");
    }
    return lead;
  });
}

function normalizeAssumptions(value) {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail("INVALID_METRIC", "assumptions must be an object");
  }
  if (Object.keys(value).some((key) => !ALLOWED_ASSUMPTION_KEYS.has(key))) {
    fail("INVALID_METRIC", "assumptions contains unsupported fields");
  }
  return {
    grossProfitPerWin: finiteNumber(value.grossProfitPerWin, "assumptions.grossProfitPerWin", { min: 0, max: 1_000_000_000 }),
    recoveryRatePct: finiteNumber(value.recoveryRatePct, "assumptions.recoveryRatePct", { min: 0, max: 100 }),
    pilotFee: finiteNumber(value.pilotFee, "assumptions.pilotFee", { min: 0, max: 1_000_000_000 }),
    operatingCost: finiteNumber(value.operatingCost, "assumptions.operatingCost", { min: 0, max: 1_000_000_000 }),
    measurementDays: finiteNumber(value.measurementDays === undefined ? 14 : value.measurementDays, "assumptions.measurementDays", { min: 1, max: 365 })
  };
}

function round(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function percent(numerator, denominator) {
  return denominator > 0 ? round((numerator / denominator) * 100) : null;
}

function summarizeGroup(items) {
  const won = items.filter((item) => item.outcome === "won").length;
  const lost = items.filter((item) => item.outcome === "lost").length;
  const open = items.filter((item) => item.outcome === "open").length;
  const resolved = won + lost;
  return {
    leads: items.length,
    won,
    lost,
    open,
    resolved,
    // Open deals are excluded: they have not reached a final outcome.
    winRatePct: percent(won, resolved)
  };
}

/**
 * Audits response-time gaps in one exported lead cohort.
 * This function is deterministic, stateless, and makes no external API calls.
 */
function auditRevenueLeakage(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    fail("INVALID_METRIC", "JSON object is required");
  }
  if (Object.keys(input).some((key) => !ALLOWED_INPUT_KEYS.has(key))) {
    fail("INVALID_METRIC", "Input contains unsupported fields; remove unused or personal-data fields");
  }
  if (!Array.isArray(input.leads)) fail("INVALID_METRIC", "leads must be an array");
  if (input.leads.length < 1) fail("INVALID_METRIC", "at least one lead is required");
  if (input.leads.length > MAX_LEADS) fail("TOO_MANY_LEADS", "At most " + MAX_LEADS + " leads can be audited", 413);

  const currency = String(input.currency || "").trim().toUpperCase();
  if (!CURRENCY_CODES.has(currency)) fail("INVALID_METRIC", "currency must be a supported ISO 4217 currency code, e.g. KZT or USD");
  const slaMinutes = finiteNumber(input.slaMinutes === undefined ? 5 : input.slaMinutes, "slaMinutes", { min: 1, max: 1440 });
  const assumptions = normalizeAssumptions(input.assumptions);
  const ids = new Set();
  const normalized = input.leads.map((lead, index) => {
    if (!lead || typeof lead !== "object" || Array.isArray(lead)) {
      fail("INVALID_METRIC", "leads[" + index + "] must be an object");
    }
    if (Object.keys(lead).some((key) => !ALLOWED_LEAD_KEYS.has(key))) {
      fail("INVALID_METRIC", "leads[" + index + "] contains unsupported fields; use only pseudonymous audit fields");
    }
    const id = String(lead.id || "").trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
      fail("INVALID_METRIC", "leads[" + index + "].id must be a pseudonymous identifier using letters, numbers, _ or -");
    }
    if (ids.has(id)) fail("DUPLICATE_LEAD_ID", "Duplicate lead id; use unique pseudonymous identifiers");
    ids.add(id);

    const createdMs = parseTimestamp(lead.createdAt, "leads[" + index + "].createdAt");
    const responseMs = parseTimestamp(lead.firstResponseAt, "leads[" + index + "].firstResponseAt", { optional: true });
    if (responseMs !== null && responseMs < createdMs) {
      fail("INVALID_METRIC", "leads[" + index + "].firstResponseAt cannot precede createdAt");
    }
    const outcome = String(lead.outcome || "").trim().toLowerCase();
    if (!OUTCOMES.has(outcome)) fail("INVALID_METRIC", "leads[" + index + "].outcome must be open, won, or lost");
    const responseMinutes = responseMs === null ? null : (responseMs - createdMs) / 60000;
    const group = responseMinutes === null ? "noRecordedResponse" : responseMinutes <= slaMinutes ? "withinSla" : "late";
    return { id, outcome, responseMinutes, group };
  });

  const withinSla = normalized.filter((lead) => lead.group === "withinSla");
  const late = normalized.filter((lead) => lead.group === "late");
  const noRecordedResponse = normalized.filter((lead) => lead.group === "noRecordedResponse");
  const respondedMinutes = normalized.filter((lead) => lead.responseMinutes !== null).map((lead) => lead.responseMinutes).sort((a, b) => a - b);
  const median = respondedMinutes.length === 0 ? null : respondedMinutes.length % 2
    ? respondedMinutes[(respondedMinutes.length - 1) / 2]
    : (respondedMinutes[respondedMinutes.length / 2 - 1] + respondedMinutes[respondedMinutes.length / 2]) / 2;
  const p90 = respondedMinutes.length === 0 ? null : respondedMinutes[Math.ceil(respondedMinutes.length * 0.9) - 1];

  const noRecordedResponseLost = noRecordedResponse.filter((lead) => lead.outcome === "lost").length;
  const lateLost = late.filter((lead) => lead.outcome === "lost").length;
  const noRecordedResponseOpen = noRecordedResponse.filter((lead) => lead.outcome === "open").length;
  const lateOpen = late.filter((lead) => lead.outcome === "open").length;
  const lostWithPotentialResponseGap = noRecordedResponseLost + lateLost;
  const openWithPotentialResponseGap = noRecordedResponseOpen + lateOpen;
  const atRiskCount = lostWithPotentialResponseGap;
  let scenario = null;
  if (assumptions) {
    const illustrativeGrossProfit = atRiskCount * assumptions.recoveryRatePct / 100 * assumptions.grossProfitPerWin;
    scenario = {
      atRiskLeadCount: atRiskCount,
      openLeadCountExcludedFromScenario: openWithPotentialResponseGap,
      recoveryRatePct: assumptions.recoveryRatePct,
      grossProfitPerWin: assumptions.grossProfitPerWin,
      illustrativeGrossProfitIfAssumptionHolds: round(illustrativeGrossProfit),
      pilotFee: round(assumptions.pilotFee),
      operatingCost: round(assumptions.operatingCost),
      illustrativeNetContributionAfterStatedCosts: round(illustrativeGrossProfit - assumptions.pilotFee - assumptions.operatingCost),
      measurementDays: assumptions.measurementDays,
      isForecast: false
    };
  }

  return {
    schemaVersion: "samurai.revenue-recovery.audit.v1",
    currency,
    slaMinutes,
    summary: {
      totalLeads: normalized.length,
      recordedFirstResponses: respondedMinutes.length,
      noRecordedFirstResponse: noRecordedResponse.length,
      responsesWithinSla: withinSla.length,
      responsesAfterSla: late.length,
      recordedResponseRatePct: percent(respondedMinutes.length, normalized.length),
      slaCompliancePct: percent(withinSla.length, normalized.length),
      medianRecordedResponseMinutes: median === null ? null : round(median),
      p90RecordedResponseMinutes: p90 === null ? null : round(p90)
    },
    outcomesByResponseGroup: {
      withinSla: summarizeGroup(withinSla),
      late: summarizeGroup(late),
      noRecordedResponse: summarizeGroup(noRecordedResponse)
    },
    leakageReview: {
      lostLeadsWithNoRecordedResponse: noRecordedResponseLost,
      lostLeadsWithLateResponse: lateLost,
      openLeadsWithNoRecordedResponse: noRecordedResponseOpen,
      openLeadsWithLateResponse: lateOpen,
      totalLostLeadsWithPotentialResponseGap: lostWithPotentialResponseGap,
      totalOpenLeadsWithPotentialResponseGap: openWithPotentialResponseGap,
      totalUnconvertedLeadsWithPotentialResponseGap: lostWithPotentialResponseGap + openWithPotentialResponseGap,
      interpretation: "Potential response gap only. Economic recovery scenarios use closed-lost leads only; open leads are reported separately and excluded. Missing timestamps can mean missing logging, and response speed alone does not prove causation."
    },
    illustrativeScenario: scenario,
    dataQuality: {
      wonWithoutRecordedFirstResponse: noRecordedResponse.filter((lead) => lead.outcome === "won").length
    },
    limitations: [
      "This report describes only the supplied cohort; missing timestamps are not proof that no contact happened.",
      "Response-time and win-rate associations do not prove causation.",
      "The illustrative scenario uses only operator-supplied assumptions and is not a prediction, revenue guarantee, or independently verified ROI.",
      "No names, emails, messages, or other direct identifiers are needed; use pseudonymous lead IDs.",
      "No data is persisted and no outreach is sent by this module."
    ]
  };
}

module.exports = { auditRevenueLeakage, parseCsvLeads, MAX_LEADS, MAX_CSV_BYTES };
