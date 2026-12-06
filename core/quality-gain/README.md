# SAMURAI X18 Quality Gain Engine

## Purpose

The X18 Quality Gain Engine is a deterministic quality gate for comparing a measured baseline with a candidate release. The target is **at least +18% in each of seven dimensions**, not merely +18% in a weighted average:

1. Security
2. Reliability
3. Correctness
4. Performance
5. Maintainability
6. Observability
7. Commercial outcome

It does not claim that a release has improved until the caller supplies measurements and evidence references for every dimension.

## Decision contract

- `ACCEPT`: every dimension is at or above the configured target and no dimension regresses.
- `HOLD`: evidence is incomplete or one or more dimensions are below target without a measured regression.
- `REJECT`: any individual metric regresses, even if another metric in the same dimension could hide it in the weighted average.

Each metric declares its direction (`higher` or `lower`), baseline, candidate, weight, sample count, unit, evidence reference, SHA-256 digest and UTC observation timestamp. Metrics are weighted only within their own dimension; the seven dimensions are weighted equally so one easy-to-improve area cannot hide a weak one.

Metric uplift is clamped to [-100%, +100%] to limit outlier domination. Baselines must be positive; use a domain-specific positive normalization metric when the raw measure can be zero.

## Example

```js
const { evaluateQualityGain } = require("./quality-gain/engine");

const report = evaluateQualityGain({ metrics: measuredMetrics });
if (report.decision !== "ACCEPT") {
  throw new Error("Release quality gate: " + report.decision);
}
```

## Security and honesty boundaries

- The evaluator is pure and deterministic; it performs no network access, writes, deployment, or paid calls.
- It rejects unknown fields, duplicate IDs, missing dimensions, malformed evidence metadata, invalid values and invalid timestamps.
- The CLI requires an `evidenceFiles` mapping for every metric and verifies each local artifact against its declared SHA-256 digest before computing a decision. Artifacts must be unique safe basenames beside the report, regular non-symlink files, and no larger than 5 MiB. This proves integrity against the supplied digest, not the truthfulness or origin of measurements. No remote evidence is fetched.
- The evaluator and provenance builder do not create baseline measurements. CI, benchmark harnesses, security tests and commercial analytics must supply them.
- The X18 workflow runs syntax and provenance tests on pull requests without privileged permissions. Its manual release job evaluates a committed report, creates a provenance manifest binding the report and every evidence digest to the repository commit and workflow run, then signs that manifest with GitHub Artifact Attestations (Sigstore). The manifest is uploaded as a 30-day workflow artifact. This establishes workflow provenance and digest integrity; it does not independently prove the truthfulness of measurements or identify who originally collected them. It is not an automatic deployment gate. GitHub only exposes `workflow_dispatch` after the workflow exists on the default branch, so the signing job cannot be dispatched until this workflow is merged into the default branch.
- No claim of +18% improvement is made by adding this code. The +18% is an acceptance threshold that must be earned by real measurements.

## Run

From `core/`:

```bash
node --test quality-gain/*.test.js
npm run quality-gate -- ./path/to/quality-report.json
```

CLI exit codes: 0 = ACCEPT, 2 = HOLD, 3 = REJECT, 64 = invalid or unsafe input. Reports must include `metrics` and `evidenceFiles`, mapping every metric ID to a unique evidence filename in the same directory. The CLI rejects symlinks and files above 1 MiB (report) or 5 MiB (each evidence artifact), and does not modify inputs.

To run the manual GitHub Actions gate, commit a measured report and all referenced evidence files under `core/quality-gain/reports/`, then open Actions → SAMURAI X18 Quality Gate → Run workflow and provide the report path. No example report with invented measurements is shipped. The standard Core CI syntax-checks the evaluator, CLI and provenance builder and executes all quality-gain tests via `npm test`.

## Measurement Engine

The collector converts two independently captured snapshots into the evidence-backed report consumed by X18. It does not invent observations, simulate production traffic, infer revenue or claim +18% improvement.

Each snapshot is JSON with `schemaVersion: 1`, ISO-8601 UTC `capturedAt`, bounded `sourceRef`, and 7–100 metrics. A metric contains `id`, one X18 `dimension`, `direction` (`higher` or `lower`), `unit`, and 1–10,000 finite non-negative `samples`. Baseline and candidate must have matching IDs, dimensions, directions and units. The collector uses the median, requires positive baseline medians, and preserves raw samples in per-metric evidence artifacts.

Run from `core/`:

```bash
node quality-gain/measurement.js --baseline ./baseline.json --candidate ./candidate.json --out-dir ./measurement-run-001
npm run quality-gate -- ./measurement-run-001/quality-report.json
```

Output directory must not exist. Files use owner-only permissions and are never overwritten. The report is written last; an interrupted run may leave evidence without a report. The X18 CLI independently verifies every evidence digest. SHA-256 proves byte integrity, not source truthfulness. This collector is not a scanner, load generator, CRM/payment connector or revenue attribution system. Commercial metrics must come from actual business data and a documented attribution window; without it X18 remains HOLD.


## Automated evidence pipeline

The Core CI emits a 30-day artifact containing:
- `ci-summary.json`: TAP test totals, commit/run identity, per-job conclusion and hashes of captured CI outputs;
- `benchmark.json`: 30 raw monotonic-time samples for the 100-metric X18 evaluator workload, pinned to the exact commit;
- `npm-audit.json`: raw npm dependency-audit report. Vulnerabilities remain evidence, not a reason to silently mark the scan as passing.

The source adapter combines these with two independently supplied inputs:
- `maintainability.json`: `{ schemaVersion: 1, capturedAt, sourceRef, commitSha, tool, filesScanned, diagnostics }` from a named static-analysis tool;
- `commercial.json`: `{ schemaVersion: 1, capturedAt, sourceRef, system, currency: "KZT", attributionWindowDays, qualifiedLeadCount, revenuePerQualifiedLeadSamples }` exported from a real CRM/finance system. Do not create sample values to make the gate pass.

After downloading the CI artifact, put all five files in a source directory and run once for each commit:

```bash
npm run quality-snapshot -- --input-dir ./baseline-source --out ./baseline.json
npm run quality-snapshot -- --input-dir ./candidate-source --out ./candidate.json
npm run quality-measure -- --baseline ./baseline.json --candidate ./candidate.json --out-dir ./measurement-run-001
npm run quality-gate -- ./measurement-run-001/quality-report.json
```

The source adapter derives seven explicitly named metrics: weighted npm audit health, CI job success rate, test pass rate, X18 evaluator latency, static-analysis health, CI evidence coverage and KZT revenue per qualified lead. Original source files are SHA-256 hashed and their names, byte lengths and digests are embedded in each snapshot and copied into per-metric evidence. Benchmark and CI snapshots must refer to the same commit. Baseline and candidate must use comparable tools, units, windows and configuration.

## Maintainability and commercial source capture

### Static maintainability evidence

Core CI now runs `quality-gain/maintainability.js` without installing another package. It scans bounded JavaScript source files, excludes dependency/build/data directories, does not follow symlinks, pins the report to the exact Git commit and emits the existing `maintainability.json` adapter schema. The report is included in the CI source-evidence artifact.

The analyzer currently counts three deterministic heuristic rules: deferred-work markers in comments (`TODO`, `FIXME`, `HACK`, `XXX`), source lines longer than 180 characters and files longer than 800 lines. The resulting diagnostic-density score is a **maintainability proxy**, not an AST-based complexity score, an ESLint/Sonar replacement or a complete code-quality verdict. Baseline and candidate must use the same analyzer version, file scope and rules. It adds no npm dependencies.

Local invocation from `core/`:

```bash
mkdir -p ./private && chmod 700 ./private
npm run quality-maintainability -- --root . --out ./private/maintainability.json --commit <40-char-commit-sha> --source-ref static-analysis://local/run/<run-id>
```

### Importing real CRM / finance observations

The importer accepts a normalized, privacy-filtered JSON export. It does not connect to a CRM, fetch URLs, invent transactions or send customer data to GitHub. Required input shape:

```json
{
  "schemaVersion": 1,
  "system": "<actual CRM or finance source name>",
  "currency": "KZT",
  "attributionWindowDays": 30,
  "asOf": "<UTC timestamp after every included attribution window has closed>",
  "records": [
    {
      "leadKey": "<64-character hexadecimal HMAC-SHA-256 pseudonym>",
      "qualifiedAt": "<UTC qualification timestamp>",
      "revenueKzt": 0
    }
  ]
}
```

This is a schema illustration, not real commercial evidence. Each record represents one qualified lead; `revenueKzt` is the sum actually attributed to that lead inside the stated window. A zero is retained for a qualified lead with no realized revenue. Duplicate keys, PII-like keys, extra fields, non-KZT amounts, negative/fractional amounts, malformed dates and leads whose attribution window has not fully elapsed are rejected. The importer outputs per-lead revenue samples but does not retain lead keys or other customer identifiers. Lead keys must be generated as HMAC-SHA-256 pseudonyms using a secret kept outside the export; a plain unsalted hash of a phone number or email is not sufficient. The input must contain no names, email addresses, phone numbers or free-text notes.

Run from `core/`:

```bash
mkdir -p ./private && chmod 700 ./private
npm run quality-commercial-import -- --input ./private/crm-export.json --out ./private/commercial.json
```

The report is created with owner-only file permissions and no-overwrite semantics. Its source reference binds the exact input bytes by SHA-256 and includes the attribution cutoff date. The output still contains commercially sensitive per-lead revenue values: keep both input and output outside Git, public CI artifacts and issue attachments. The importer performs no upload or network call.

The source adapter accepts zero-revenue observations. The measurement collector still requires a positive baseline median; a zero candidate median remains a genuine measured collapse, not a passing result. Compare baseline and candidate using the same CRM/finance source, lead qualification definition, currency, attribution window and matured cohort rule. Revenue per qualified lead is not profit, margin or causal ROI.


Important boundaries:
- The benchmark measures the X18 evaluator itself, not the whole SamuraiOS product or browser runtime.
- Static-analysis health is a proxy derived from the named analyzer's diagnostic count per scanned file; it is not a full maintainability assessment.
- CI reliability and observability are bounded by the jobs and evidence actually included in the CI summary.
- Commercial revenue per qualified lead is not causal ROI or profit. Use the same attribution window, source system, currency and qualification definition for both sides.
- Missing source files, mismatched commits, empty test runs, malformed audit reports, unpinned benchmarks, negative/non-finite commercial samples, immature attribution windows or source-integrity failures stop snapshot creation. The gate must remain HOLD until every dimension has comparable evidence.
