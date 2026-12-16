"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  digest,
  signManifest,
  verifyArtifactBinding
} = require("./source-integrity");

function fixture() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const artifact = Buffer.from("samurai-artifact-v1");
  const sbom = Buffer.from('{"bomFormat":"CycloneDX"}');
  const sourceSha = "a".repeat(40);
  const manifest = {
    schema: "x10thinc-artifact-manifest/v1",
    sourceSha,
    artifactDigest: digest(artifact),
    sbomDigest: digest(sbom)
  };
  const provenance = {
    sourceSha,
    artifactDigest: manifest.artifactDigest,
    sbomDigest: manifest.sbomDigest
  };
  const signature = signManifest(manifest, privateKey);
  return { publicKey, artifact, sbom, sourceSha, manifest, provenance, signature };
}

test("valid signed manifest binds source, artifact, SBOM and provenance", () => {
  const f = fixture();
  const result = verifyArtifactBinding({ ...f, expectedSourceSha: f.sourceSha });
  assert.equal(result.verified, true);
  assert.deepEqual(result.failures, []);
});

test("wrong source SHA is rejected", () => {
  const f = fixture();
  const result = verifyArtifactBinding({ ...f, expectedSourceSha: "b".repeat(40) });
  assert.equal(result.verified, false);
  assert.ok(result.failures.includes("source_sha_mismatch"));
});

test("artifact substitution is rejected", () => {
  const f = fixture();
  const result = verifyArtifactBinding({
    ...f,
    expectedSourceSha: f.sourceSha,
    artifact: Buffer.from("substituted-artifact")
  });
  assert.equal(result.verified, false);
  assert.ok(result.failures.includes("artifact_digest_mismatch"));
});

test("tampered manifest signature is rejected", () => {
  const f = fixture();
  const tampered = { ...f.manifest, sourceSha: "c".repeat(40) };
  const result = verifyArtifactBinding({
    ...f,
    manifest: tampered,
    expectedSourceSha: tampered.sourceSha
  });
  assert.equal(result.verified, false);
  assert.ok(result.failures.includes("manifest_signature_invalid"));
});
