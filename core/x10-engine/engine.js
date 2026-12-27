"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const { createStore } = require("./store");
const { planGoal, validatePlan, createOllamaPlanner } = require("./planner");
const { verifyStep, verifyTask } = require("./critic");
const { createToolRegistry } = require("./tools");
const { createEvidenceLedger } = require("./evidence");

const TERMINAL = new Set(["COMPLETED", "BLOCKED", "FAILED", "CANCELLED"]);
function isToolEnabled(name, tool) {
  if (!tool || tool.enabled !== true || tool.risk !== "READ_ONLY") return false;
  const disabled = new Set(String(process.env.X10_DISABLED_TOOLS || "").split(",").map(value => value.trim()).filter(Boolean));
  return !disabled.has(name);
}
const MAX_GOAL_CHARS = 2000;
const MAX_OUTPUT_BYTES = 32 * 1024;

function now() { return new Date().toISOString(); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function claimOwnerIsAlive(owner) {
  if (!owner || !Number.isInteger(owner.pid) || owner.pid < 1) return false;
  if (owner.pid === process.pid) {
    const processStartedAt = Date.now() - process.uptime() * 1000;
    const claimedAt = Date.parse(owner.claimedAt || "");
    return Number.isFinite(claimedAt) && claimedAt >= processStartedAt;
  }
  try {
    process.kill(owner.pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function createEngine(options = {}) {
  const dataDir = path.resolve(options.dataDir || process.env.DATA_DIR || path.join(__dirname, "..", "data"));
  const store = options.store || createStore(options.storeFile || path.join(dataDir, "x10-engine.json"));
  const evidence = options.evidence || createEvidenceLedger(options.evidenceFile || path.join(dataDir, "x10-evidence.jsonl"));
  const tools = options.tools || createToolRegistry({ store, browserAdapter: options.browserAdapter || null });
  const clock = options.clock || now;

  const executionCoordinationEnabled = options.executionCoordinationEnabled === true;
  const executionCoordinator = options.executionCoordinator || null;
  if (executionCoordinationEnabled && (!executionCoordinator ||
      typeof executionCoordinator.reserveForTask !== "function" ||
      typeof executionCoordinator.beginDispatch !== "function" ||
      typeof executionCoordinator.recordActionResult !== "function" ||
      typeof executionCoordinator.markOutcomeUnknown !== "function" ||
      typeof executionCoordinator.settle !== "function" ||
      typeof executionCoordinator.releaseBeforeDispatch !== "function")) {
    throw Object.assign(new Error("X10_EXECUTION_COORDINATOR_REQUIRED"), { code: "X10_EXECUTION_COORDINATOR_REQUIRED" });
  }

  function validResourceBudget(budget) {
    return Boolean(budget && typeof budget === "object" && !Array.isArray(budget) &&
      typeof budget.budgetKey === "string" && /^[a-zA-Z0-9._:-]{1,80}$/.test(budget.budgetKey) &&
      Number.isSafeInteger(budget.amount) && budget.amount > 0 &&
      typeof budget.unit === "string" && /^[a-zA-Z0-9._:-]{1,24}$/.test(budget.unit) &&
      typeof budget.measureUsage === "function");
  }
  let plannerConfigurationError = null;
  let configuredPlanner = options.planner || null;
  if (!options.planner && String(process.env.X10_PLANNER_PROVIDER || "").toLowerCase() === "ollama") {
    try {
      configuredPlanner = createOllamaPlanner({
        model: options.ollamaModel,
        baseUrl: options.ollamaBaseUrl,
        fetch: options.fetch
      });
    } catch (error) {
      plannerConfigurationError = String(error.code || error.message || "PLANNER_CONFIGURATION_INVALID").slice(0, 120);
      configuredPlanner = async () => ({
        accepted: false,
        planner: "ollama-local-planner/v1",
        reason: "PLANNER_CONFIGURATION_INVALID"
      });
    }
  }

  function event(task, type, details = {}) {
    const record = { type, at: clock(), details };
    task.events.push(record);
    evidence.append({ taskId: task.id, taskSchema: task.schema, ...record });
  }

  function createTask({ goal, metadata = {} } = {}) {
    const clean = String(goal || "").trim();
    if (!clean) throw Object.assign(new Error("GOAL_REQUIRED"), { code: "GOAL_REQUIRED" });
    if (clean.length > MAX_GOAL_CHARS) throw Object.assign(new Error("GOAL_TOO_LONG"), { code: "GOAL_TOO_LONG" });
    const task = {
      schema: "samurai-x10-task/v1",
      id: crypto.randomUUID(),
      goal: clean,
      metadata: metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {},
      state: "QUEUED",
      planner: null,
      steps: [],
      events: [],
      result: null,
      proof: null,
      createdAt: clock(),
      updatedAt: clock()
    };
    event(task, "TASK_CREATED");
    return store.create(task);
  }

  async function planTask(task) {
    task.state = "PLANNING";
    event(task, "PLANNING_STARTED");
    task.updatedAt = clock();
    store.update(task);
    let planned;
    try {
      planned = configuredPlanner
        ? await configuredPlanner(task.goal, clone(task))
        : planGoal(task.goal);
    } catch (error) {
      task.state = "BLOCKED";
      task.planner = configuredPlanner ? "configured-planner" : "offline-rule-planner/v1";
      task.result = { ok: false, code: String(error.code || error.message || "PLANNER_FAILED").slice(0, 120) };
      event(task, "PLANNER_FAILED", task.result);
      task.updatedAt = clock();
      store.update(task);
      return task;
    }
    task.planner = planned.planner || "injected-planner";
    if (!planned.accepted) {
      task.state = "BLOCKED";
      task.result = { ok: false, code: planned.reason || "PLANNING_REJECTED", supportedIntents: planned.supportedIntents || [] };
      event(task, "PLANNING_BLOCKED", task.result);
      task.updatedAt = clock();
      store.update(task);
      return task;
    }
    const validation = validatePlan(planned, tools);
    const coordinatedSteps = executionCoordinationEnabled
      ? planned.steps.filter(step => Boolean(tools.get(step.tool)?.resourceBudget))
      : [];
    const coordinationInvalid = coordinatedSteps.length > 1 ||
      coordinatedSteps.some(step => !validResourceBudget(tools.get(step.tool).resourceBudget));
    const uncoordinatedBudgetedSteps = !executionCoordinationEnabled &&
      planned.steps.some(step => Boolean(tools.get(step.tool)?.resourceBudget));
    if (!validation.ok || coordinationInvalid || uncoordinatedBudgetedSteps || planned.steps.some(step => !isToolEnabled(step.tool, tools.get(step.tool)))) {
      task.state = "BLOCKED";
      task.result = { ok: false, code: coordinationInvalid ? "EXECUTION_RESOURCE_BUDGET_INVALID_OR_MULTIPLE" : (uncoordinatedBudgetedSteps ? "EXECUTION_COORDINATION_REQUIRED" : (validation.reason || "TOOL_POLICY_BLOCKED")) };
      event(task, "PLAN_REJECTED", task.result);
      task.updatedAt = clock();
      store.update(task);
      return task;
    }
    task.steps = planned.steps.map((step, index) => ({
      index, tool: step.tool, input: step.input || {}, status: "PENDING", result: null, critic: null
    }));
    event(task, "PLAN_ACCEPTED", { stepCount: task.steps.length, planner: task.planner });
    return task;
  }

  async function executeStep(task, step) {
    const tool = tools.get(step.tool);
    if (!tool || !isToolEnabled(step.tool, tools.get(step.tool))) {
      step.status = "BLOCKED";
      step.error = "TOOL_NOT_ALLOWED";
      return;
    }
    if (tool.risk !== "READ_ONLY" && !options.approval) {
      step.status = "BLOCKED";
      step.error = "HUMAN_APPROVAL_REQUIRED";
      return;
    }
    step.status = "RUNNING";
    step.startedAt = clock();
    event(task, "STEP_STARTED", { index: step.index, tool: step.tool });
    store.update(task);

    let coordination = null;
    let timeout;
    const controller = new AbortController();
    try {
    const resourceBudget = executionCoordinationEnabled ? tool.resourceBudget : null;
    if (resourceBudget) {
      const operationId = crypto.randomUUID();
      const envelopeHash = "sha256:" + crypto.createHash("sha256").update(JSON.stringify({
        schema: "samurai-x10-resource-envelope/v1",
        taskId: task.id,
        taskVersion: task.version,
        step: step.index,
        tool: step.tool,
        input: step.input || {},
        budgetKey: resourceBudget.budgetKey,
        amount: resourceBudget.amount,
        unit: resourceBudget.unit
      })).digest("hex");
      const reserved = executionCoordinator.reserveForTask({
        taskId: task.id,
        expectedVersion: task.version,
        operationId,
        envelopeHash,
        budgetKey: resourceBudget.budgetKey,
        amount: resourceBudget.amount,
        unit: resourceBudget.unit
      });
      // Preserve live step object references; replacing task.steps here would make
      // executeStep mutate a detached step while the persisted task remains PENDING.
      task.version = reserved.task.version;
      task.metadata = reserved.task.metadata;
      task.updatedAt = reserved.task.updatedAt;
      coordination = { operationId, taskVersion: task.version, resourceBudget, released: false, unknown: false, settled: false };
      try {
        executionCoordinator.beginDispatch({
          taskId: task.id,
          operationId,
          taskVersion: task.version,
          action: "tool_run",
          target: step.tool,
          step: step.index
        });
      } catch (error) {
        try {
          executionCoordinator.releaseBeforeDispatch({
            operationId, taskVersion: task.version, reason: "PRE_DISPATCH_ABORT"
          });
          coordination.released = true;
        } catch {
          try {
            executionCoordinator.markOutcomeUnknown({
              operationId, taskVersion: task.version, reason: "DISPATCH_INTENT_PERSISTENCE_UNCERTAIN"
            });
            coordination.unknown = true;
          } catch {}
        }
        throw error;
      }
    }

      const output = await Promise.race([
        Promise.resolve().then(() => tool.run(clone(step.input), { taskId: task.id, signal: controller.signal })),
        new Promise((_, reject) => {
          timeout = setTimeout(() => {
            controller.abort();
            reject(Object.assign(new Error("TOOL_OUTCOME_UNKNOWN"), { code: "TOOL_OUTCOME_UNKNOWN" }));
          }, Math.max(100, Math.min(tool.timeoutMs || 5000, 30000)));
        })
      ]);
      if (coordination) {
        executionCoordinator.recordActionResult({
          taskId: task.id,
          operationId: coordination.operationId,
          taskVersion: coordination.taskVersion,
          action: "tool_run",
          step: step.index
        });
      }
      const serialized = JSON.stringify(output);
      if (Buffer.byteLength(serialized || "", "utf8") > MAX_OUTPUT_BYTES) throw new Error("TOOL_OUTPUT_TOO_LARGE");
      step.result = output;
      step.status = "SUCCEEDED";
      step.finishedAt = clock();
      step.critic = verifyStep(step, output);
      if (coordination && step.critic.verdict === "PASS") {
        const actualAmount = coordination.resourceBudget.measureUsage(output, clone(step.input));
        if (!Number.isSafeInteger(actualAmount) || actualAmount < 0) {
          throw Object.assign(new Error("X10_RESOURCE_USAGE_MEASUREMENT_INVALID"), { code: "X10_RESOURCE_USAGE_MEASUREMENT_INVALID" });
        }
        executionCoordinator.settle({
          operationId: coordination.operationId,
          taskVersion: coordination.taskVersion,
          actualAmount,
          evidenceHash: "sha256:" + step.critic.evidenceHash
        });
        coordination.settled = true;
      }
      if (step.critic.verdict !== "PASS") {
        step.status = "FAILED";
        step.error = "KILL_CRITIC_REJECTED_RESULT";
      }
      event(task, step.status === "SUCCEEDED" ? "STEP_VERIFIED" : "STEP_REJECTED", {
        index: step.index, evidenceHash: step.critic.evidenceHash, verdict: step.critic.verdict
      });
    } catch (error) {
      if (coordination && !coordination.released && !coordination.unknown && !coordination.settled) {
        try {
          executionCoordinator.markOutcomeUnknown({
            operationId: coordination.operationId,
            taskVersion: coordination.taskVersion,
            reason: String(error.code || error.message || "RESOURCE_EXECUTION_OUTCOME_UNKNOWN").slice(0, 120)
          });
          coordination.unknown = true;
        } catch {}
      }
      step.status = "FAILED";
      step.error = String(error.code || error.message || "TOOL_FAILED").slice(0, 120);
      step.finishedAt = clock();
      event(task, "STEP_FAILED", { index: step.index, error: step.error });
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  async function runTask(id) {
    let task = store.get(id);
    if (!task) throw Object.assign(new Error("TASK_NOT_FOUND"), { code: "TASK_NOT_FOUND" });
    if (TERMINAL.has(task.state)) return task;
    if (task.state === "RUNNING" || task.state === "PLANNING" || task.state === "VERIFYING") {
      throw Object.assign(new Error("TASK_ALREADY_RUNNING"), { code: "TASK_ALREADY_RUNNING" });
    }
    if (task.state === "RECOVERY_REQUIRED") throw Object.assign(new Error("TASK_RECOVERY_REQUIRED"), { code: "TASK_RECOVERY_REQUIRED" });
    if (task.state !== "QUEUED") throw Object.assign(new Error("TASK_NOT_RUNNABLE"), { code: "TASK_NOT_RUNNABLE" });

    const claimed = store.claimTask(id, "QUEUED", {
      pid: process.pid,
      token: crypto.randomUUID(),
      claimedAt: new Date().toISOString()
    });
    if (!claimed) {
      const latest = store.get(id);
      if (!latest) throw Object.assign(new Error("TASK_NOT_FOUND"), { code: "TASK_NOT_FOUND" });
      if (TERMINAL.has(latest.state)) return latest;
      throw Object.assign(new Error("TASK_ALREADY_RUNNING"), { code: "TASK_ALREADY_RUNNING" });
    }
    task = await planTask(claimed);
    store.update(task);
    if (task.state === "BLOCKED") {
      task.claimOwner = null;
      return store.update(task);
    }

    task.state = "RUNNING";
    event(task, "EXECUTION_STARTED");
    task.updatedAt = clock();
    store.update(task);

    for (const step of task.steps) {
      if (step.status === "SUCCEEDED") continue;
      if (step.status !== "PENDING") {
        task.state = "FAILED";
        task.result = { ok: false, code: "NON_RETRYABLE_STEP_STATE", step: step.index };
        event(task, "EXECUTION_HALTED", task.result);
        break;
      }
      await executeStep(task, step);
      task.updatedAt = clock();
      store.update(task);
      if (step.status !== "SUCCEEDED") {
        task.state = "FAILED";
        task.result = { ok: false, code: step.error || "STEP_FAILED", step: step.index };
        event(task, "EXECUTION_HALTED", task.result);
        break;
      }
    }

    if (task.state === "RUNNING") {
      task.state = "VERIFYING";
      event(task, "TASK_VERIFICATION_STARTED");
      task.proof = verifyTask(task);
      task.state = task.proof.decision === "VERIFIED" ? "COMPLETED" : "BLOCKED";
      task.result = { ok: task.state === "COMPLETED", code: task.state };
      event(task, "TASK_VERIFIED", { decision: task.proof.decision, proofHash: task.proof.proofHash });
    }
    task.claimOwner = null;
    task.updatedAt = clock();
    return store.update(task);
  }

  function recoverInterrupted() {
    const recovered = [];
    for (const original of store.list(200)) {
      if (original.state !== "RUNNING" && original.state !== "PLANNING" && original.state !== "VERIFYING") continue;
      if (claimOwnerIsAlive(original.claimOwner)) continue;
      const task = { ...original, state: "RECOVERY_REQUIRED", claimOwner: null, updatedAt: clock() };
      event(task, "RECOVERY_REQUIRED", { reason: "process_interrupted" });
      store.update(task);
      recovered.push(task.id);
    }
    return recovered;
  }

  function resumeTask(id) {
    const task = store.get(id);
    if (!task) throw Object.assign(new Error("TASK_NOT_FOUND"), { code: "TASK_NOT_FOUND" });
    if (task.state !== "RECOVERY_REQUIRED") throw Object.assign(new Error("TASK_NOT_RECOVERABLE"), { code: "TASK_NOT_RECOVERABLE" });
    const unsafe = task.steps.some(step => (step.status === "RUNNING" || step.status === "PENDING") && !isToolEnabled(step.tool, tools.get(step.tool)));
    if (unsafe) throw Object.assign(new Error("RECOVERY_REQUIRES_MANUAL_REVIEW"), { code: "RECOVERY_REQUIRES_MANUAL_REVIEW" });
    task.steps = task.steps.map(step => step.status === "RUNNING"
      ? { ...step, status: "FAILED", error: "INTERRUPTED_RESULT_UNKNOWN" }
      : step);
    if (task.steps.some(step => step.status === "FAILED")) {
      task.state = "FAILED";
      task.result = { ok: false, code: "INTERRUPTED_RESULT_UNKNOWN" };
      event(task, "RECOVERY_STOPPED", task.result);
      task.updatedAt = clock();
      return store.update(task);
    }
    task.state = "QUEUED";
    task.claimOwner = null;
    event(task, "RECOVERY_RESUMED");
    task.updatedAt = clock();
    return store.update(task);
  }

  function health() {
    const storage = store.health();
    return {
      ok: true,
      engine: "SAMURAI X10",
      runtime: "x10-engine-runtime/v1",
      autonomy: "BOUNDED",
      planner: plannerConfigurationError
        ? "CONFIG_ERROR"
        : configuredPlanner
          ? (String(process.env.X10_PLANNER_PROVIDER || "").toLowerCase() === "ollama" ? "LOCAL_OLLAMA" : "INJECTED")
          : "OFFLINE_RULES",
      plannerConfigurationError,
      tools: [...tools.keys()].filter(name => isToolEnabled(name, tools.get(name))),
      policies: { maxSteps: 5, maxGoalChars: MAX_GOAL_CHARS, defaultRisk: "READ_ONLY", arbitraryCodeExecution: false },
      storage,
      executionCoordination: { enabled: executionCoordinationEnabled, mode: executionCoordinationEnabled ? "OPT_IN_READ_ONLY_RESOURCE_METERING" : "DISABLED" },
      evidence: evidence.verify()
    };
  }

  return { createTask, runTask, resumeTask, recoverInterrupted, getTask: id => store.get(id), listTasks: limit => store.list(limit), health, store, evidence };
}

module.exports = { createEngine, TERMINAL };
