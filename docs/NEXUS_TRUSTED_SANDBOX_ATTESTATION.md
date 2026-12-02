# NEXUS trusted sandbox attestation boundary

## Status

This change adds a trusted re-test workflow. It is a security foundation, not a production activation.

- The candidate-triggered `nexus-sandbox.yml` workflow is treated as an untrusted artifact producer.
- The new `nexus-trusted-attestation.yml` runs from the repository default branch via `workflow_run`.
- It downloads only the candidate patch artifact, validates the patch with an inline allowlist owned by the trusted workflow, and rejects test files, package manifests, workflow files, configuration, binary changes, renames, and mode changes.
- It reconstructs the base commit, applies the patch in an isolated Docker container with network disabled, and runs the test suite from the trusted base. The patch cannot replace that test suite or its package scripts.
- It creates a new receipt from the trusted retest and attests that receipt. It does not reuse or trust the receipt created by the candidate workflow.

## Important limitations

1. GitHub only runs this `workflow_run` workflow after the workflow file has reached the repository default branch. A PR branch cannot establish its own trust anchor.
2. The current `core/interop/sandbox-proof.js` verifier still expects the legacy candidate-workflow signer and candidate `headSha` as the attestation source digest. It does not yet validate `trustedWorkflowRunId`, `trustedWorkflowSha`, or the trusted workflow path in the new receipt. Therefore this change MUST NOT be treated as an end-to-end verified proof until the verifier is updated and tested against a real GitHub attestation.
3. The current candidate workflow may still produce an untrusted receipt. The new workflow intentionally ignores that receipt and reruns the patch.
4. The trusted workflow must be tested after merge on a disposable PR. Required proof: the workflow run is associated with the default-branch workflow revision, the candidate patch is independently re-tested, the resulting receipt is attested, and the verifier accepts the actual attestation with exact repository/run/commit binding.
5. No production Core endpoint, secret, webhook, branch protection, or deployment configuration is changed here.

## Acceptance criteria for the next implementation block

- Update the verifier to require the trusted workflow identity and trusted workflow commit from the receipt.
- Verify the trusted workflow run by exact run ID, repository, workflow path/name, default-branch ref, and trusted workflow SHA.
- Verify the attestation against the trusted workflow source digest, not the candidate PR head SHA.
- Download and verify the actual artifact from a successful trusted workflow run; unit mocks alone are insufficient.
- Add regression tests proving candidate-controlled receipts and candidate workflow attestations cannot reach `SANDBOX_VERIFIED`.
- Keep merge authorization disabled until the full chain has live evidence.

## Safety invariant

A candidate PR may propose source changes, but it must not control the allowlist, test suite, receipt generator, trusted workflow identity, or attestation policy used to certify those changes.
