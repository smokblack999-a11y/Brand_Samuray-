"use strict";

const express = require("express");
const crypto = require("node:crypto");
const { chromium } = require("playwright");
const { validateTask } = require("./policy");
const { inspectAction, inspectResult, isAllowedHost } = require("./firewall");
const { createJobStore } = require("./job-store");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));

const API_KEY = String(process.env.COMPUTER_AGENT_API_KEY || "");
const PORT = Number(process.env.PORT || 8790);
const HOST = "127.0.0.1";
const jobStore = createJobStore();
jobStore.recoverInterrupted();
const jobControllers = new Map();

function persistJob(job) {
  const current = jobStore.get(job.id);
  if (!current) throw Object.assign(new Error("JOB_NOT_FOUND"), { code: "JOB_NOT_FOUND" });
  if (current.version !== job.version) {
    if (["completed", "failed", "blocked", "cancelled", "outcome_unknown"].includes(current.status)) {
      Object.assign(job, current);
      return current;
    }
    if (current.status === "cancelling" && job.status !== "cancelled") {
      Object.assign(job, current, {
        status: "outcome_unknown",
        result: { error: "CANCELLATION_RACED_WITH_EXECUTION", automaticRetry: false },
        finishedAt: new Date().toISOString()
      });
    } else {
      job.version = current.version;
    }
  }
  Object.assign(job, jobStore.update(job));
  return job;
}

function auth(req, res, next) {
  const supplied = String(req.get("X-API-Key") || "");
  const a = Buffer.from(API_KEY), b = Buffer.from(supplied);
  if (!API_KEY || a.length !== b.length || !crypto.timingSafeEqual(a,b)) {
    return res.status(401).json({ ok:false, error:"UNAUTHORIZED" });
  }
  next();
}

app.get("/health", (_req,res) => res.json({ok:true, service:"SAMURAI Computer Agent", version:"0.4.0", storage:jobStore.health()}));

app.post("/v1/jobs", auth, async (req,res) => {
  let task;
  try { task = validateTask(req.body); }
  catch (error) { return res.status(400).json({ok:false,error:error.message}); }
  const id = crypto.randomUUID();
  const job = { id, status:"queued", createdAt:new Date().toISOString(), result:null };
  const controller = new AbortController();
  try { Object.assign(job, jobStore.create(job)); } catch (error) { return res.status(503).json({ok:false,error:error.code || "JOB_STORE_UNAVAILABLE"}); }
  jobControllers.set(id,controller);
  res.status(202).json({ok:true,job});
  runJob(job,task,controller.signal).catch(error => {
    if (controller.signal.aborted) {
      job.status = "cancelled";
      job.result = { error: "JOB_CANCELLED" };
    } else {
      job.status = error.code === "PROMPT_INJECTION_SUSPECTED" || error.code === "HIGH_IMPACT_ACTION_REQUIRES_OWNER" || error.code === "SENSITIVE_FIELD_OWNER_ONLY" ? "blocked" : "failed";
      job.result = { error: error.code || error.message, reason: error.message };
    }
    job.finishedAt = new Date().toISOString();
    persistJob(job);
  }).finally(() => jobControllers.delete(id));
});

app.delete("/v1/jobs/:id", auth, (req,res) => {
  const job = jobStore.get(req.params.id);
  if (!job) return res.status(404).json({ok:false,error:"JOB_NOT_FOUND"});
  const controller = jobControllers.get(req.params.id);
  if (controller && !controller.signal.aborted && !["completed","failed","blocked","cancelled"].includes(job.status)) {
    controller.abort();
    job.status = "cancelling";
    persistJob(job);
    return res.status(202).json({ok:true,job});
  }
  return res.json({ok:true,job});
});

app.get("/v1/jobs/:id", auth, (req,res) => {
  const job = jobStore.get(req.params.id);
  if (!job) return res.status(404).json({ok:false,error:"JOB_NOT_FOUND"});
  res.json({ok:true,job});
});

function gateError(decision) {
  const error = new Error(decision.reason || decision.code);
  error.code = decision.code;
  return error;
}

async function runJob(job,task,signal = null) {
  job.status = "running";
  // Persist before opening the browser: a restart must not replay this job.
  persistJob(job);
  const browser = await chromium.launch({ headless:true });
  const abortBrowser = () => { browser.close().catch(() => {}); };
  if (signal?.aborted) abortBrowser();
  else signal?.addEventListener("abort", abortBrowser, { once:true });
  let context;
  try {
    if (signal?.aborted) throw new Error("JOB_CANCELLED");
    context = await browser.newContext({ acceptDownloads:false, serviceWorkers:"block" });
    // Check every browser request, including redirects, navigations and subresources.
    // This is defense in depth; production still requires network-level egress isolation
    // to close DNS-rebinding and non-HTTP browser-channel gaps.
    await context.route("**/*", async (route) => {
      const allowed = await isAllowedHost(route.request().url(), task.allowedHosts);
      if (!allowed) return route.abort("blockedbyclient");
      return route.continue();
    });
    const page = await context.newPage();
    const journal = [];
    await page.goto(task.url,{waitUntil:"domcontentloaded",timeout:30000});
    const initialUrl = inspectResult(page.url());
    if (!initialUrl.allowed) throw gateError(initialUrl);
    journal.push({action:"navigate",url:initialUrl.value,at:new Date().toISOString()});
    for (const step of task.steps) {
      if (step.action === "navigate") {
        const next = new URL(step.value, page.url());
        if (!(await isAllowedHost(next.toString(),task.allowedHosts))) throw new Error("NAVIGATION_OUTSIDE_ALLOWED_HOSTS");
        await page.goto(next.toString(),{waitUntil:"domcontentloaded",timeout:30000});
      } else {
        const locator = page.locator(step.target).first();
        const element = await locator.evaluate((el) => ({
          text:(el.innerText || el.textContent || "").slice(0,1000),
          label:el.getAttribute("aria-label") || "",
          title:el.getAttribute("title") || "",
          href:el.getAttribute("href") || "",
          name:el.getAttribute("name") || "",
          type:el.getAttribute("type") || ""
        }));
        const decision = inspectAction({action:step.action,target:step.target,element,taskIntent:task.intent});
        if (!decision.allowed) throw gateError(decision);
        if (step.action === "fill") {
          await locator.fill(String(step.value ?? ""));
        } else if (step.action === "click") {
          await locator.click({timeout:10000});
        } else if (step.action === "read") {
          const raw = await locator.innerText({timeout:10000});
          const result = inspectResult(raw);
          if (!result.allowed) throw gateError(result);
          journal.push({action:"read",target:step.target,value:result.value,redactions:result.redactions,at:new Date().toISOString()});
        }
      }
      journal.push({action:step.action,target:step.target || null,at:new Date().toISOString()});
    }
    const safeUrl = inspectResult(page.url());
    const safeTitle = inspectResult(await page.title());
    if (!safeUrl.allowed) throw gateError(safeUrl);
    if (!safeTitle.allowed) throw gateError(safeTitle);
    job.status = "completed";
    job.result = { finalUrl:safeUrl.value, title:safeTitle.value, journal };
    job.finishedAt = new Date().toISOString();
    persistJob(job);
    await context.close();
  } finally {
    signal?.removeEventListener("abort", abortBrowser);
    if (context) await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  if (!API_KEY && process.env.NODE_ENV === "production") throw new Error("COMPUTER_AGENT_API_KEY_REQUIRED");
  app.listen(PORT,HOST,() => console.log(JSON.stringify({event:"computer_agent_listening",host:HOST,port:PORT})));
}
module.exports = { app, validateTask, runJob, jobStore };
