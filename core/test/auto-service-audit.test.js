"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { auditAutoService } = require("../auto-service/audit");
const { parseCsvLeads } = require("../revenue-recovery/audit");

const sample = {
  currency: "KZT",
  slaMinutes: 5,
  leads: [
    { id: "A", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: "2026-12-01T09:02:00Z", outcome: "won", source: "whatsapp", serviceType: "detailing" },
    { id: "B", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: "2026-12-01T09:20:00Z", outcome: "lost", source: "instagram", serviceType: "diagnostics" },
    { id: "C", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: null, outcome: "open", source: "whatsapp", serviceType: "detailing" }
  ]
};

test("audits overall lead response and breaks results down by source and service type", () => {
  const report = auditAutoService(sample);
  assert.equal(report.schemaVersion, "samurai.auto-service.revenue-audit.v1");
  assert.equal(report.vertical, "auto_service");
  assert.equal(report.summary.totalLeads, 3);
  assert.equal(report.summary.responsesWithinSla, 1);
  assert.equal(report.summary.responsesAfterSla, 1);
  assert.equal(report.summary.noRecordedFirstResponse, 1);
  assert.equal(report.breakdown.bySource.whatsapp.totalLeads, 2);
  assert.equal(report.breakdown.bySource.instagram.totalLeads, 1);
  assert.equal(report.breakdown.byServiceType.detailing.totalLeads, 2);
  assert.equal(report.breakdown.byServiceType.diagnostics.totalLeads, 1);
  assert.equal("leads" in report, false);
});

test("defaults missing optional dimensions to other", () => {
  const report = auditAutoService({
    currency: "KZT",
    leads: [{ id: "X", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: null, outcome: "open" }]
  });
  assert.equal(report.breakdown.bySource.other.totalLeads, 1);
  assert.equal(report.breakdown.byServiceType.other.totalLeads, 1);
});

test("rejects unknown source and service categories", () => {
  assert.throws(() => auditAutoService({
    ...sample,
    leads: [{ ...sample.leads[0], source: "customer@example.com" }]
  }), error => error.code === "INVALID_METRIC");
  assert.throws(() => auditAutoService({
    ...sample,
    leads: [{ ...sample.leads[0], serviceType: "private customer details" }]
  }), error => error.code === "INVALID_METRIC");
});

test("CSV adapter accepts approved segmentation and rejects direct-identifier columns", () => {
  const csv = [
    "lead_id,created_at,first_response_at,outcome,source,service_type",
    "A,2026-12-01T09:00:00Z,2026-12-01T09:02:00Z,won,whatsapp,detailing"
  ].join("\n");
  const leads = parseCsvLeads(csv, { includeSegments: true });
  assert.equal(leads[0].source, "whatsapp");
  assert.equal(leads[0].serviceType, "detailing");

  const unsafe = [
    "lead_id,created_at,first_response_at,outcome,source,service_type,customer_email",
    "A,2026-12-01T09:00:00Z,2026-12-01T09:02:00Z,won,whatsapp,detailing,private@example.com"
  ].join("\n");
  assert.throws(() => parseCsvLeads(unsafe), error => error.code === "INVALID_CSV");
});


test("rejects direct-identifier properties in JSON lead records", () => {
  assert.throws(() => auditAutoService({
    currency: "KZT",
    leads: [{
      id: "A",
      createdAt: "2026-12-01T09:00:00Z",
      firstResponseAt: null,
      outcome: "open",
      source: "whatsapp",
      serviceType: "detailing",
      customerEmail: "private@example.com"
    }]
  }), error => error.code === "INVALID_METRIC" && !error.message.includes("private@example.com"));
});
