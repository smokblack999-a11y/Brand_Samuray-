"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  createMailStore,
  inspectDomain,
  seedKnownDomains,
  KNOWN_DOMAIN_SEEDS
} = require("../index");

async function main() {
  const outputDir = process.env.MAIL_AUDIT_OUTPUT || path.join(process.cwd(), "mail-audit-output");
  fs.mkdirSync(outputDir, { recursive: true });
  const dbPath = path.join(outputDir, "mail-intelligence-live.sqlite");
  const store = createMailStore({ filePath: dbPath });
  try {
    seedKnownDomains(store);
    const results = [];
    for (const item of KNOWN_DOMAIN_SEEDS) {
      const result = await inspectDomain(item.domain);
      store.recordScan(item.domain, result);
      results.push({
        provider: item.provider,
        country: item.country,
        source: item.source,
        provenanceStatus: "unknown",
        ...result
      });
      console.log(JSON.stringify({
        domain: item.domain,
        mx: result.mx.status,
        spf: result.spf.status,
        dmarc: result.dmarc.status,
        ns: result.ns.status,
        a: result.a.status
      }));
    }
    const report = {
      generatedAt: new Date().toISOString(),
      auditType: "public_dns_read_only",
      domainsRequested: KNOWN_DOMAIN_SEEDS.length,
      domainsChecked: results.length,
      provenance: "The domain list was user-supplied; provider association and source provenance remain unverified.",
      scope: ["MX", "TXT/SPF", "_dmarc TXT", "NS", "A"],
      notTested: ["mailbox existence", "SMTP/IMAP/POP3 connectivity", "authentication", "DKIM selectors", "domain ownership", "registration eligibility"],
      results
    };
    fs.writeFileSync(path.join(outputDir, "mail-intelligence-live-report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    console.log("AUDIT_SUMMARY " + JSON.stringify({
      domainsChecked: results.length,
      mxPresent: results.filter(x => x.mx.status === "present").length,
      mxAbsent: results.filter(x => x.mx.status === "absent").length,
      mxErrors: results.filter(x => x.mx.status === "error").length,
      report: "mail-intelligence-live-report.json",
      sqlite: "mail-intelligence-live.sqlite"
    }));
  } finally {
    store.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
