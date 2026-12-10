# SAMURAI Revenue Recovery — synthetic demonstration

> **Synthetic data only.** These 12 rows are fabricated test fixtures. They are not a customer dataset, market benchmark, or evidence of revenue loss.

## Input

- File: `examples/revenue-recovery-demo.csv`
- Cohort: 12 fabricated leads
- Currency: KZT (display metadata only; no revenue is inferred from timestamps)
- SLA threshold: 5 elapsed minutes
- Required columns only: `lead_id`, `created_at`, `first_response_at`, `outcome`

## Expected output

| Metric | Result |
|---|---:|
| Leads in cohort | 12 |
| First response timestamp recorded | 9 (75.00%) |
| No first response timestamp recorded | 3 |
| Response within 5-minute SLA | 5 (41.67% of all leads) |
| Response after SLA | 4 |
| Median recorded response time | 5 minutes |
| P90 recorded response time | 20 minutes |
| Unconverted leads with a potential response gap | 4 |

### Outcome by response group

| Group | Leads | Won | Lost | Open | Closed win rate |
|---|---:|---:|---:|---:|---:|
| Within SLA | 5 | 2 | 1 | 2 | 66.67% |
| Late | 4 | 2 | 2 | 0 | 50.00% |
| No recorded response | 3 | 1 | 1 | 1 | 50.00% |

Closed win rate excludes open leads. The no-recorded-response group contains one won lead, which demonstrates why a blank timestamp cannot be treated as proof that no contact occurred.

## Interpretation

The synthetic cohort has incomplete response logging and response times outside the selected SLA. This supports a workflow investigation, not a claim that four leads were lost because of slow response. The report cannot establish causality, incremental conversion, or recovered profit.

## Demo acceptance checklist

1. Run the sample CSV through the audit endpoint in a non-production test environment.
2. Confirm 12 leads, 9 recorded responses, 3 missing timestamps and 5 within-SLA responses.
3. Confirm the API returns a structured report and request ID.
4. Confirm no data is persisted and no outbound message is sent.
5. Replace synthetic rows with a client-approved, pseudonymized export only after the client agrees to the data-handling terms.

## Pilot decision

A paid pilot should be offered only after a real client export passes data-quality checks and the client agrees on the baseline period, SLA definition, outcome semantics, scope, fee and measurement window. No revenue-lift guarantee is made.
