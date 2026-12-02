# NEXUS trusted sandbox attestation

## What this change does

This is a child change to the base-controlled `pull_request_target` sandbox workflow introduced in PR #173.

- The workflow definition and policy are loaded from the PR base revision, not candidate code.
- The candidate diff is fetched as data and restricted to at most 20 added/modified `core/**/*.js` files.
- Test files, package manifests, workflow files, environment files, and other non-runtime paths are excluded.
- The test image and test suite come from the exact base commit.
- Candidate patch execution happens only in an isolated Docker container with network disabled and no secrets passed into the container.
- After a successful trusted retest, the workflow creates a receipt itself and publishes a GitHub build-provenance attestation for that receipt.

## Receipt binding

The receipt binds:
- repository;
- base commit and candidate head commit;
- patch and test-log SHA-256 digests;
- trusted workflow run ID;
- trusted workflow source SHA;
- trusted workflow path and event type;
- pull request number;
- successful test conclusion and sandbox policy fields.

The candidate PR does not supply or control the receipt generator or attestation step.

## Not yet VERIFIED end-to-end

This PR does not by itself activate NEXUS repair authorization. The verifier currently present in the layered NEXUS implementation (PR #153 branch) still needs a corresponding update to:
- require the trusted workflow path/event/run ID/source SHA in the receipt;
- verify the trusted workflow run by exact run ID and repository;
- require the expected trusted workflow name and `pull_request_target` event;
- verify the attestation source digest against the receipt's trusted workflow SHA, not the candidate head SHA;
- verify a real artifact and attestation produced by a post-merge run, not only mocked CLI output.

The trusted workflow is not executed as a trusted workflow on its own introduction PR. It must first be reviewed and merged through the normal protected-branch process; only then can a disposable follow-up PR exercise the base-controlled workflow.

No production endpoints, secrets, webhook settings, deployments, or merge authorization are changed by this PR.

## GitHub Actions policy prerequisite

GitHub's current documentation states that its default policy for public repositories can block `pull_request_target`, with enforcement for affected repositories beginning on 2026-12-02. The repository-specific Actions event policy was not readable through the available connection, so permission to execute this event is **UNKNOWN / NOT VERIFIED**. Before relying on this workflow, an administrator must confirm the event is allowed in the repository's Actions policy. Do not weaken other repository protections to make the workflow run.
