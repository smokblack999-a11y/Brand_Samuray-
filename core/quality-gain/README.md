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

## Measurement Engine\n\nThe collector converts two independently captured snapshots into the evidence-backed report consumed by X18. It does not invent observations, simulate production traffic, infer revenue or claim +18% improvement.\n\nEach snapshot is JSON with `schemaVersion: 1`, ISO-8601 UTC `capturedAt`, bounded `sourceRef`, and 7–100 metrics. A metric contains `id`, one X18 `dimension`, `direction` (`higher` or `lower`), `unit`, and 1–10,000 finite non-negative `samples`. Baseline and candidate must have matching IDs, dimensions, directions and units. The collector uses the median, requires positive baseline medians, and preserves raw samples in per-metric evidence artifacts.\n\nRun from `core/`:\n\n```bash\nnode quality-gain/measurement.js --baseline ./baseline.json --candidate ./candidate.json --out-dir ./measurement-run-001\nnpm run quality-gate -- ./measurement-run-001/quality-report.json\n```\n\nOutput directory must not exist. Files use owner-only permissions and are never overwritten. The report is written last; an interrupted run may leave evidence without a report. The X18 CLI independently verifies every evidence digest. SHA-256 proves byte integrity, not source truthfulness. This collector is not a scanner, load generator, CRM/payment connector or revenue attribution system. Commercial metrics must come from actual business data and a documented attribution window; without it X18 remains HOLD.\n