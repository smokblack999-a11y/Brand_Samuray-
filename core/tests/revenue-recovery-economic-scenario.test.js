"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { auditRevenueLeakage } = require("../revenue-recovery/audit");

test("economic recovery scenario excludes open leads and reports them separately", () => {
  const report = auditRevenueLeakage({
    currency: "KZT",
    slaMinutes: 5,
    assumptions: {
      grossProfitPerWin: 25000,
      recoveryRatePct: 20,
      pilotFee: 49000,
      operatingCost: 0,
      measurementDays: 14
    },
    leads: [
      { id: "lost-no-response", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: null, outcome: "lost" },
      { id: "lost-late", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: "2026-12-01T09:20:00Z", outcome: "lost" },
      { id: "open-no-response", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: null, outcome: "open" },
      { id: "open-late", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: "2026-12-01T09:20:00Z", outcome: "open" },
      { id: "won-late", createdAt: "2026-12-01T09:00:00Z", firstResponseAt: "2026-12-01T09:20:00Z", outcome: "won" }
    ]
  });

  assert.equal(report.leakageReview.totalLostLeadsWithPotentialResponseGap, 2);
  assert.equal(report.leakageReview.totalOpenLeadsWithPotentialResponseGap, 2);
  assert.equal(report.leakageReview.totalUnconvertedLeadsWithPotentialResponseGap, 4);
  assert.equal(report.illustrativeScenario.atRiskLeadCount, 2);
  assert.equal(report.illustrativeScenario.openLeadCountExcludedFromScenario, 2);
  assert.equal(report.illustrativeScenario.illustrativeGrossProfitIfAssumptionHolds, 10000);
  assert.equal(report.illustrativeScenario.isForecast, false);
});
