"use strict";

const dns = require("node:dns/promises");
const { normalizeDomain } = require("./domain-normalizer");

function classifyDnsError(error) {
  if (error && ["ENODATA", "ENOTFOUND", "NXDOMAIN"].includes(error.code)) return "absent";
  return "error";
}

async function safeResolve(fn) {
  try {
    return { status: "present", records: await fn() };
  } catch (error) {
    return { status: classifyDnsError(error), records: [], errorCode: error?.code || "DNS_ERROR" };
  }
}

function flattenTxt(records) {
  return records.map(parts => parts.join(""));
}

async function inspectDomain(input, options = {}) {
  const domain = normalizeDomain(input);
  const resolver = options.resolver || dns;
  const [mx, txt, ns, a] = await Promise.all([
    safeResolve(() => resolver.resolveMx(domain)),
    safeResolve(() => resolver.resolveTxt(domain)),
    safeResolve(() => resolver.resolveNs(domain)),
    safeResolve(() => resolver.resolve4(domain))
  ]);

  const txtRecords = flattenTxt(txt.records);
  const spfRecords = txtRecords.filter(record => /^v=spf1(?:\s|$)/i.test(record));
  const dmarcResult = await safeResolve(() => resolver.resolveTxt("_dmarc." + domain));
  const dmarcRecords = flattenTxt(dmarcResult.records).filter(record => /^v=DMARC1(?:;|\s|$)/i.test(record));

  const selectors = Array.isArray(options.dkimSelectors) ? options.dkimSelectors : [];
  const dkim = [];
  for (const selector of selectors.slice(0, 10)) {
    if (typeof selector !== "string" || !/^[a-zA-Z0-9_-]{1,63}$/.test(selector)) continue;
    const result = await safeResolve(() => resolver.resolveTxt(selector + "._domainkey." + domain));
    const records = flattenTxt(result.records);
    dkim.push({
      selector,
      status: records.some(record => /v=DKIM1/i.test(record)) ? "present" : result.status,
      recordCount: records.length
    });
  }

  return {
    domain,
    checkedAt: new Date().toISOString(),
    mx: { status: mx.status, records: mx.records.map(item => ({ exchange: item.exchange, priority: item.priority })) },
    spf: { status: spfRecords.length ? "present" : txt.status === "error" ? "error" : "absent", records: spfRecords },
    dmarc: { status: dmarcRecords.length ? "present" : dmarcResult.status, records: dmarcRecords },
    dkim: selectors.length ? dkim : { status: "not_checked", reason: "DKIM selectors are provider-specific and were not supplied" },
    ns: { status: ns.status, records: ns.records },
    a: { status: a.status, records: a.records },
    limitations: [
      "DNS records do not prove that a mailbox exists or can be registered.",
      "DKIM cannot be exhaustively checked without known selectors.",
      "SMTP/IMAP service availability and authentication are not tested."
    ]
  };
}

module.exports = { inspectDomain, classifyDnsError };
