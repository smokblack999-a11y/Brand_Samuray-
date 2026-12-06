"use strict";

/**
 * Offline bounded planner. It deliberately supports a tiny, auditable intent set.
 * A model-backed planner can be injected later; it must return the same validated plan shape.
 */
const MAX_STEPS = 5;

function planGoal(goal) {
  const text = String(goal || "").trim().toLowerCase();
  if (!text) return { accepted: false, reason: "GOAL_REQUIRED" };

  if (/^(health|status|проверь состояние ядра|проверить состояние ядра|статус ядра|проверь ядро)$/.test(text)) {
    return {
      accepted: true,
      planner: "offline-rule-planner/v1",
      steps: [{ tool: "core.health", input: {} }]
    };
  }

  return {
    accepted: false,
    planner: "offline-rule-planner/v1",
    reason: "PLANNER_CAPABILITY_MISSING",
    supportedIntents: ["health", "status", "проверь состояние ядра"]
  };
}

function validatePlan(plan, tools) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > MAX_STEPS) {
    return { ok: false, reason: "PLAN_SIZE_INVALID" };
  }
  for (const step of plan.steps) {
    if (!step || typeof step.tool !== "string" || !tools.has(step.tool)) {
      return { ok: false, reason: "TOOL_NOT_ALLOWLISTED" };
    }
    if (step.input !== undefined && (step.input === null || typeof step.input !== "object" || Array.isArray(step.input))) {
      return { ok: false, reason: "TOOL_INPUT_INVALID" };
    }
  }
  return { ok: true };
}

module.exports = { MAX_STEPS, planGoal, validatePlan };
