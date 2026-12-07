"use strict";

const MAX_TASK_CHARS = 12000;

const EXPERTS = Object.freeze({
  code: {
    id: "code",
    label: "Code Expert",
    capabilities: ["code_review", "debugging", "test_design"],
    policy: "sandbox_before_write"
  },
  security: {
    id: "security",
    label: "Security Expert",
    capabilities: ["threat_model", "security_review", "risk_analysis"],
    policy: "human_review_required"
  },
  revenue: {
    id: "revenue",
    label: "Revenue Expert",
    capabilities: ["lead_analysis", "offer_design", "sales_process_review"],
    policy: "no_external_actions"
  },
  research: {
    id: "research",
    label: "Research Expert",
    capabilities: ["source_review", "evidence_synthesis", "fact_check"],
    policy: "evidence_required"
  },
  vision: {
    id: "vision",
    label: "Vision Expert",
    capabilities: ["image_analysis", "document_visual_review"],
    policy: "input_media_required"
  },
  general: {
    id: "general",
    label: "General Expert",
    capabilities: ["reasoning", "planning", "summarization"],
    policy: "read_only_by_default"
  }
});

const SIGNALS = Object.freeze([
  ["security", /(?:\b(?:security|secure|vulnerab\w*|exploit\w*|threat\w*|attack\w*|auth\w*|permission\w*|secret\w*|token\w*|credential\w*)\b|шифр|безопас|уязвим|угроз|атак|доступ|авторизац|парол)/gi],
  ["code", /(?:\b(?:code|coding|program|debug|bug|stack trace|compile|build|test|refactor|api|function|class)\b|код|программ|ошибк[аиу]|сборк|тест|рефактор|функци)/gi],
  ["revenue", /(?:\b(?:revenue|sales|sell|customer|client|lead|conversion|pricing|profit|crm)\b|выручк|продаж|клиент|лид|конверс|цен[аыу]|прибыл)/gi],
  ["research", /(?:\b(?:research|source|citation|evidence|compare|benchmark|latest|study|paper)\b|исслед|источник|ссылк|доказательств|сравн|анализ|стать[яи])/gi],
  ["vision", /(?:\b(?:image|photo|picture|screenshot|scan|visual|ocr)\b|изображен|фото|скриншот|скан|картинк)/gi]
]);

const HIGH_RISK = /(?:\b(?:delete|erase|wipe|drop database|transfer money|payment|purchase|send message|publish|deploy|merge|grant access|disable security)\b|удалить|стереть|перевести деньги|оплатить|покупк|отправить сообщение|опубликовать|развернуть|слить|выдать доступ|отключить защит)/i;

function normalizeTask(task) {
  if (typeof task !== "string" || !task.trim()) {
    throw Object.assign(new Error("task_required"), { code: "TASK_REQUIRED" });
  }
  const clean = task.trim();
  if (clean.length > MAX_TASK_CHARS) {
    throw Object.assign(new Error("task_too_long"), { code: "TASK_TOO_LONG" });
  }
  return clean;
}

function countMatches(text, pattern) {
  return (text.match(pattern) || []).length;
}

function classifyTask(task) {
  const clean = normalizeTask(task);
  const scores = Object.fromEntries(Object.keys(EXPERTS).map(id => [id, 0]));
  const reasons = [];

  for (const [expert, pattern] of SIGNALS) {
    const count = countMatches(clean, pattern);
    if (count > 0) {
      scores[expert] = Math.min(count, 5);
      reasons.push("signal:" + expert);
    }
  }

  const ranked = Object.entries(scores)
    .filter(([id]) => id !== "general")
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = ranked.reduce((sum, [, score]) => sum + score, 0);
  const selected = !ranked.length || ranked[0][1] === 0
    ? "general"
    : ranked[0][0];
  const topScore = scores[selected];
  const confidence = selected === "general"
    ? 0.35
    : Math.round((topScore / Math.max(total, 1)) * 100) / 100;
  const risk = HIGH_RISK.test(clean) ? "high" : "normal";

  return {
    expert: EXPERTS[selected],
    confidence,
    alternatives: ranked.filter(([id, score]) => id !== selected && score > 0)
      .slice(0, 2)
      .map(([id, score]) => ({ expert: EXPERTS[id], score })),
    risk,
    reasons,
    policy: risk === "high" ? "human_approval_required" : EXPERTS[selected].policy
  };
}

function routeTask(task) {
  const classification = classifyTask(task);
  return {
    schema: "samurai-expert-route/v1",
    ...classification,
    dispatch: false,
    sideEffects: false,
    providerCall: false,
    note: "Classification only. No model, browser, filesystem, payment, messaging, or deployment action is executed."
  };
}

module.exports = { MAX_TASK_CHARS, EXPERTS, normalizeTask, classifyTask, routeTask };
