"use strict";

function assessSecurity(scan) {
  if (!scan || typeof scan !== "object") throw new TypeError("scan result is required");
  const spfStatus = scan.spf?.status === "present" ? "detected"
    : scan.spf?.status === "absent" ? "missing" : "unknown";

  const dmarcRecords = Array.isArray(scan.dmarc?.records) ? scan.dmarc.records : [];
  const policyMatch = dmarcRecords.join(" ").match(/(?:^|;)\s*p\s*=\s*(none|quarantine|reject)(?:;|\s|$)/i);
  const dmarcStatus = scan.dmarc?.status !== "present" ? (scan.dmarc?.status === "absent" ? "missing" : "unknown")
    : policyMatch ? policyMatch[1].toLowerCase() : "present_policy_unparsed";

  let dkimStatus = "unknown";
  if (Array.isArray(scan.dkim)) {
    if (!scan.dkim.length) dkimStatus = "not_detected_for_supplied_selectors";
    else if (scan.dkim.some(item => item.status === "present")) dkimStatus = "detected_for_supplied_selector";
    else if (scan.dkim.every(item => item.status === "absent")) dkimStatus = "not_detected_for_supplied_selectors";
  }

  return {
    checks: {
      spf: { status: spfStatus, meaning: "Record presence only; SPF syntax and DNS lookup limits are not validated." },
      dmarc: { status: dmarcStatus, meaning: "Published DMARC policy hint; full policy correctness is not validated." },
      dkim: { status: dkimStatus, meaning: "Only explicitly supplied selectors are checked." }
    },
    numericScore: null,
    disclaimer: "This is a DNS configuration signal review, not a complete mail-security certification."
  };
}

module.exports = { assessSecurity };
