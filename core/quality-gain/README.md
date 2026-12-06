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
- `REJECT`: at least one dimension regresses.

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
- A declared SHA-256 digest is metadata only until checked. The exported `verifyEvidenceArtifact({ content, expectedHash, maxBytes })` helper can verify locally supplied bytes with SHA-256 and constant-time digest comparison; it rejects empty/oversized artifacts. It performs no network access. The evaluator itself does **not** fetch or independently retrieve referenced artifacts, so its report explicitly says `independentArtifactVerification: NOT_PERFORMED`.
- The evaluator does not create baseline measurements. CI, benchmark harnesses, security tests and commercial analytics must supply them.
- It is not yet wired into a production release pipeline or public API. This PR adds the tested evaluation engine and contract; mandatory release enforcement is a separate integration gate.
- No claim of +18% improvement is made by adding this code. The +18% is an acceptance threshold that must be earned by real measurements.

## Run

From `core/`:

```bash
node --test quality-gain/engine.test.js quality-gain/cli.test.js
npm run quality-gate -- ./path/to/quality-report.json
```

CLI exit codes: 0 = ACCEPT, 2 = HOLD, 3 = REJECT, 64 = invalid or unsafe input. The CLI reads a local JSON report only, rejects symlinks and files above 1 MiB, and does not modify the report.
