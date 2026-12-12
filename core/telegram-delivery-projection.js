"use strict";

function parseObject(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function buildLeadProjection(event) {
  const payload = parseObject(event.payload_json);
  const seed = parseObject(event.lead_seed_json);
  const lead = payload.lead && typeof payload.lead === "object" && !Array.isArray(payload.lead)
    ? payload.lead
    : {};
  const patch = { ...lead };

  if (Object.prototype.hasOwnProperty.call(payload, "reply")) patch.reply = payload.reply;

  const state = String(event.state || "");
  const deliveryState = String(event.delivery_state || "");
  patch.status = state === "reply_sending" ? "reply_sending"
    : state === "reply_unknown" ? "reply_unknown"
      : state === "failed" ? "failed"
        : state === "completed" ? "completed"
          : "processing";

  patch.error = state === "failed" ? (event.error || "processing failed") : null;
  patch.replyError = state === "reply_unknown" ? (event.error || "send outcome unknown") : null;
  patch.replyDelivery = deliveryState === "sent" ? "sent"
    : deliveryState === "attempting" ? "attempting"
      : deliveryState === "unknown" ? "unknown"
        : null;
  patch.replySentAt = deliveryState === "sent" ? (event.updated_at || null) : null;
  if (event.updated_at) patch.updatedAt = event.updated_at;

  return { seed, patch };
}

/** Rebuild JSON CRM rows from the durable SQLite delivery ledger. */
function reconcileLeadRows(rows, events) {
  if (!Array.isArray(rows) || !Array.isArray(events)) throw new TypeError("rows and events must be arrays");

  const nextRows = rows.map(row => ({ ...row }));
  const byEventKey = new Map();
  nextRows.forEach((row, index) => {
    if (row?.eventKey) byEventKey.set(row.eventKey, index);
  });

  let reconciled = 0;
  let created = 0;
  let changed = 0;
  let missing = 0;

  for (const event of events) {
    const eventKey = String(event?.event_key || "");
    if (!eventKey) continue;
    const { seed, patch } = buildLeadProjection(event);
    let index = byEventKey.get(eventKey);

    if (index === undefined) {
      const id = String(seed.id || event.lead_id || "");
      if (!id) {
        missing += 1;
        continue;
      }
      const recovered = {
        ...seed,
        id,
        eventKey,
        createdAt: seed.createdAt || event.created_at || event.updated_at || new Date(0).toISOString(),
        ...patch
      };
      index = nextRows.length;
      nextRows.push(recovered);
      byEventKey.set(eventKey, index);
      created += 1;
      changed += 1;
      reconciled += 1;
      continue;
    }

    const current = nextRows[index];
    const updated = { ...current, ...patch };
    if (JSON.stringify(current) !== JSON.stringify(updated)) {
      nextRows[index] = updated;
      changed += 1;
    }
    reconciled += 1;
  }

  return { rows: nextRows, reconciled, created, changed, missing };
}

module.exports = { buildLeadProjection, reconcileLeadRows };
