"use strict";

const crypto = require("node:crypto");

function canonicalize(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonicalize(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

function digest(value) {
  return "sha256:" + crypto.createHash("sha256").update(value).digest("hex");
}

function signManifest(manifest, privateKey) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new TypeError("manifest_object_required");
  }
  return crypto.sign(null, Buffer.from(canonicalize(manifest)), privateKey).toString("base64");
}

function verifyArtifactBinding({
  manifest,
  expectedSourceSha,
  artifact,
  sbom,
  provenance,
  signature,
  publicKey
} = {}) {
  const failures = [];
  const shaPattern = /^[a-f0-9]{40,64}$/i;

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    failures.push("manifest_missing");
  } else {
    if (!shaPattern.test(String(manifest.sourceSha || ""))) failures.push("invalid_source_sha");
    if (!shaPattern.test(String(expectedSourceSha || ""))) failures.push("invalid_expected_source_sha");
    if (manifest.sourceSha !== expectedSourceSha) failures.push("source_sha_mismatch");

    if (artifact === undefined || artifact === null) {
      failures.push("artifact_bytes_missing");
    } else if (manifest.artifactDigest !== digest(Buffer.from(artifact))) {
      failures.push("artifact_digest_mismatch");
    }

    if (sbom === undefined || sbom === null) {
      failures.push("sbom_bytes_missing");
    } else if (manifest.sbomDigest !== digest(Buffer.from(sbom))) {
      failures.push("sbom_digest_mismatch");
    }

    if (!provenance || typeof provenance !== "object") {
      failures.push("provenance_missing");
    } else {
      if (provenance.sourceSha !== manifest.sourceSha) failures.push("provenance_source_mismatch");
      if (provenance.artifactDigest !== manifest.artifactDigest) failures.push("provenance_artifact_mismatch");
      if (provenance.sbomDigest !== manifest.sbomDigest) failures.push("provenance_sbom_mismatch");
    }

    if (!signature || !publicKey) {
      failures.push("signature_or_public_key_missing");
    } else {
      try {
        const valid = crypto.verify(
          null,
          Buffer.from(canonicalize(manifest)),
          publicKey,
          Buffer.from(signature, "base64")
        );
        if (!valid) failures.push("manifest_signature_invalid");
      } catch {
        failures.push("manifest_signature_verification_error");
      }
    }
  }

  return {
    verified: failures.length === 0,
    failures,
    sourceSha: manifest && manifest.sourceSha || null,
    artifactDigest: manifest && manifest.artifactDigest || null,
    sbomDigest: manifest && manifest.sbomDigest || null,
    verifier: "x10thinc-source-integrity-v1"
  };
}

module.exports = { canonicalize, digest, signManifest, verifyArtifactBinding };
