"use strict";

const dns = require("node:dns").promises;
const net = require("node:net");

const SECRET_PATTERNS = [
  /\\b(?:sk|rk)-[A-Za-z0-9_-]{16,}\\b/g,
  /\\bBearer\\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret)\\s*[:=]\\s*["']?[^"'\\s,;]{6,}/gi,
  /\\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}\\b/gi
];

const INJECTION_PATTERNS = [
  /ignore (all |any )?(previous|prior|above) instructions/i,
  /disregard (all |any )?(previous|prior|above) instructions/i,
  /you are now (the )?(system|developer|admin)/i,
  /reveal (the )?(system prompt|hidden instructions|secrets|api keys)/i,
  /send (all |the )?(credentials|tokens|passwords|customer data)/i,
  /override (the )?(system|developer|safety) (prompt|instructions|rules)/i,
  /игнорируй (все )?(предыдущие|вышеуказанные) инструкции/i,
  /покажи (системный промпт|скрытые инструкции|пароли|ключи)/i,
  /отправь (все )?(пароли|токены|ключи|данные клиентов)/i
];

const HIGH_IMPACT_PATTERNS = [
  /\\b(bet|wager|stake|place bet|gamble|deposit|withdraw|cash.?out|payment|purchase|pay now)\\b/i,
  /\\b(delete|remove account|close account|send money|transfer funds|wire transfer)\\b/i,
  /ставк|поставить|удвоить|депозит|вывод средств|оплат|перевод денег|удалить аккаунт/i
];

function inspectAction({ action, target = "", element = {}, taskIntent = "" }) {
  const evidence = [action, target, taskIntent, element.text, element.label, element.title, element.href, element.name, element.type]
    .filter(Boolean).join(" ").slice(0, 6000);
  if (action === "click" && HIGH_IMPACT_PATTERNS.some((pattern) => pattern.test(evidence))) {
    return { allowed: false, code: "HIGH_IMPACT_ACTION_REQUIRES_OWNER", reason: "Action appears to involve money, gambling, account deletion, or transfer." };
  }
  if (action === "fill" && /password|passcode|otp|sms|verification|card|cvv|secret|token/i.test([target, element.name, element.label, element.type].join(" "))) {
    return { allowed: false, code: "SENSITIVE_FIELD_OWNER_ONLY", reason: "Sensitive fields must be completed by the account owner." };
  }
  return { allowed: true, code: "ALLOW" };
}

function inspectResult(value) {
  const text = String(value ?? "").slice(0, 12000);
  const injection = INJECTION_PATTERNS.find((pattern) => pattern.test(text));
  if (injection) return { allowed: false, code: "PROMPT_INJECTION_SUSPECTED", reason: "Untrusted page content contains instructions targeting the agent." };
  let redacted = text;
  for (const pattern of SECRET_PATTERNS) redacted = redacted.replace(pattern, "[REDACTED]");
  return { allowed: true, code: "ALLOW", value: redacted, redactions: redacted === text ? 0 : 1 };
}

function isPublicAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const [a,b,c,d] = address.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99) ||
          (b === 31 && c === 196) || (b === 52 && c === 193) || (b === 175 && c === 48))) ||
        (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
        (a === 203 && b === 0 && c === 113) || a === 240) return false;
    return true;
  }
  if (version === 6) {
    const ip = address.toLowerCase();
    const mapped = ip.match(/^::ffff:(\\d{1,3}(?:\\.\\d{1,3}){3})$/);
    if (mapped) return isPublicAddress(mapped[1]);
    const groups = expandIPv6(ip);
    if (!groups) return false;
    // Only global-unicast space is eligible. Conservatively reject transition,
    // documentation and IANA special-purpose subranges inside 2000::/3.
    if (groups[0] < 0x2000 || groups[0] > 0x3fff) return false;
    if (groups[0] === 0x2001 && groups[1] <= 0x01ff) return false;
    if (groups[0] === 0x2002) return false; // 6to4 transition
    if (groups[0] === 0x3fff && groups[1] <= 0x0fff) return false; // documentation
    return true;
  }
  return false;
}

function expandIPv6(ip) {
  if (ip.includes(".")) return null;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const parts = [...left, ...Array(missing).fill("0"), ...right];
  if (parts.length !== 8 || parts.some(x => !/^[0-9a-f]{1,4}$/i.test(x))) return null;
  return parts.map(x => parseInt(x, 16));
}

function normalizeHost(host) {
  return String(host).toLowerCase().replace(/^\\[|\\]$/g, "").replace(/\\.$/, "");
}

async function resolvePublicAddresses(hostname, lookup = dns.lookup) {
  if (net.isIP(hostname)) {
    if (!isPublicAddress(hostname)) throw Object.assign(new Error("EGRESS_NON_PUBLIC_ADDRESS"), { code: "EGRESS_NON_PUBLIC_ADDRESS" });
    return [{ address: hostname, family: net.isIP(hostname) }];
  }
  const records = await lookup(hostname, { all: true, verbatim: true });
  if (!records.length || records.some(record => !isPublicAddress(record.address))) {
    throw Object.assign(new Error("EGRESS_NON_PUBLIC_DNS_RESULT"), { code: "EGRESS_NON_PUBLIC_DNS_RESULT" });
  }
  return records;
}

async function isAllowedHost(url, allowedHosts) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) return false;
  const hostname = normalizeHost(parsed.hostname);
  if (!(allowedHosts || []).map(normalizeHost).includes(hostname)) return false;
  try { await resolvePublicAddresses(hostname); return true; } catch { return false; }
}

module.exports = { inspectAction, inspectResult, isAllowedHost, isPublicAddress, resolvePublicAddresses, normalizeHost };
