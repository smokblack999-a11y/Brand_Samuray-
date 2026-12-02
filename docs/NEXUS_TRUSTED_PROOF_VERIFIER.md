# NEXUS trusted sandbox proof binding

## Scope

This branch extends the NEXUS evidence-ingestion implementation with a trusted sandbox workflow and a verifier that accepts only that workflow's receipt. It is based on the current head of PR #153 and does not modify PR #153 or any existing branch.

## Trust contract

The accepted receipt must bind all of the following:

- repository, base SHA and candidate head SHA;
- exact candidate patch digest and trusted test-log digest;
- trusted workflow run ID (also the receipt's workflowRunId);
- trusted workflow source SHA, required to equal the PR base SHA;
- exact workflow path `.github/workflows/nexus-trusted-sandbox.yml`;
- event `pull_request_target`;
- pull-request number and repository default branch;
- success result, network-disabled sandbox and no secrets passed to the test container.

The verifier asks GitHub CLI to verify the SLSA provenance attestation with the exact trusted workflow signer path and `trustedWorkflowSha` as the source digest. It then independently looks up the exact workflow run ID and checks completion, success, source SHA, workflow name and event. It does not require the Actions REST `head_branch` field to equal the repository default branch: for `pull_request_target`, the run's source SHA is the base/default-branch SHA while the branch metadata can identify the PR head branch. The trusted default-branch condition is enforced by the workflow's job gate and the equality of `baseSha` and `GITHUB_SHA`.

The verifier no longer accepts candidate-workflow receipts or discovers candidate sandbox runs automatically. Missing trusted run ID is fail-closed.

## Ingestion changes

- Candidate sandbox workflow completion is no longer accepted as proof.
- The webhook handler accepts only `SAMURAI NEXUS Trusted Sandbox` with `pull_request_target`.
- The handler matches repository, base SHA, candidate head SHA and (when known) PR number to exactly one pending job.
- Artifact ingestion downloads `nexus-trusted-sandbox-<run-id>` and requires the trusted receipt and trusted test log layout.
- The orchestrator stores the originating PR number and passes it into receipt validation when available.

## Verification status

Unit tests are added for trusted receipt fields, candidate receipt rejection, workflow identity, event, base/source SHA, default branch, exact PR binding, attestation CLI arguments, and candidate-workflow run discovery rejection.

A passing unit test suite is not proof that a real GitHub attestation has been accepted. The new workflow is gated to PRs targeting the repository default branch and matching the base SHA; this branch is a child of PR #153, so its own PR-target run is expected to skip the trusted job. A real test requires the workflow to be merged into the default branch first and then exercised by a disposable PR.

## Not authorized / not implemented here

- No PR merge, production deployment, webhook configuration, secret creation, or secret rotation.
- No merge authorization is granted by this proof.
- No live GitHub attestation verification has been performed.
- GitHub repository policy permitting `pull_request_target` remains to be confirmed; the public-repository default policy may block this event.
- The final verifier-to-orchestrator live path remains blocked until the post-merge trusted run and actual artifact are verified.

