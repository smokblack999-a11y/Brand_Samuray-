"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_RECORDS = 10000;
const MAX_REVENUE_KZT = 1000000000000;
const LEAD_KEY = /^[a-f0-9]{64}$/i;
const SOURCE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[A-Za-z0-9._:/-]{1,500}$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function hash(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function isoUtc(value, label) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString() !== value) {
    fail("X18_COMMERCIAL_TIMESTAMP_INVALID", label + " must be an ISO-8601 UTC timestamp");
  }
  return Date.parse(value);
}

function exactKeys(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key)) ||
      allowed.some(key => !Object.hasOwn(value, key))) {
    fail("X18_COMMERCIAL_SCHEMA_INVALID", label + " has missing or unsupported fields");
  }
}

function positiveInteger(value, label, max = 3650) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > max) {
    fail("X18_COMMERCIAL_NUMBER_INVALID", label + " must be a positive bounded integer");
  }
  return value;
}

function readInput(filename) {
  const target = path.resolve(filename);
  let descriptor;
  try {
    const before = fs.lstatSync(target);
    if (!before.isFile() || before.isSymbolicLink() || before.size < 2 || before.size > MAX_INPUT_BYTES) {
      fail("X18_COMMERCIAL_INPUT_UNSAFE", "Input must be a regular JSON file no larger than 20 MiB");
    }
    descriptor = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      fail("X18_COMMERCIAL_INPUT_RACE", "Input changed while opening");
    }
    const bytes = fs.readFileSync(descriptor);
    if (bytes.length > MAX_INPUT_BYTES) fail("X18_COMMERCIAL_INPUT_TOO_LARGE", "Input exceeds 20 MiB");
    let value;
    try { value = JSON.parse(bytes.toString("utf8")); }
    catch { fail("X18_COMMERCIAL_JSON_INVALID", "Input is not valid JSON"); }
    return { value, bytes };
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch {}
    }
  }
}

function normalizeExport(input, bytes, { capturedAt = new Date().toISOString() } = {}) {
  exactKeys(input, ["schemaVersion", "system", "currency", "attributionWindowDays", "asOf", "records"], "commercial export");
  if (input.schemaVersion !== 1 || typeof input.system !== "string" ||
      !input.system.trim() || input.system.length > 120 || input.currency !== "KZT") {
    fail("X18_COMMERCIAL_SCHEMA_INVALID", "Export must name its source system and use KZT");
  }

  const windowDays = positiveInteger(input.attributionWindowDays, "attributionWindowDays");
  const asOf = isoUtc(input.asOf, "asOf");
  const captured = isoUtc(capturedAt, "capturedAt");
  if (asOf > captured) fail("X18_COMMERCIAL_AS_OF_FUTURE", "asOf cannot be later than the evidence capture time");

  if (!Array.isArray(input.records) || input.records.length < 1 || input.records.length > MAX_RECORDS) {
    fail("X18_COMMERCIAL_RECORDS_INVALID", "Export must contain 1..10000 qualified lead records");
  }

  const seen = new Set();
  const samples = [];
  for (const [index, record] of input.records.entries()) {
    exactKeys(record, ["leadKey", "qualifiedAt", "revenueKzt"], "records[" + index + "]");
    if (typeof record.leadKey !== "string" || !LEAD_KEY.test(record.leadKey)) {
      fail("X18_COMMERCIAL_LEAD_KEY_INVALID", "Lead keys must be 64-character hexadecimal HMAC-SHA-256 pseudonyms, not raw identifiers");
    }
    const normalizedKey = record.leadKey.toLowerCase();
    if (seen.has(normalizedKey)) fail("X18_COMMERCIAL_DUPLICATE_LEAD", "Duplicate qualified lead key at record " + index);
    seen.add(normalizedKey);

    const qualifiedAt = isoUtc(record.qualifiedAt, "records[" + index + "].qualifiedAt");
    if (qualifiedAt + windowDays * 86400000 > asOf) {
      fail("X18_COMMERCIAL_WINDOW_INCOMPLETE", "Every qualified lead must have a fully elapsed attribution window");
    }
    if (!Number.isSafeInteger(record.revenueKzt) || record.revenueKzt < 0 || record.revenueKzt > MAX_REVENUE_KZT) {
      fail("X18_COMMERCIAL_REVENUE_INVALID", "revenueKzt must be a non-negative integer bounded in KZT");
    }
    samples.push(record.revenueKzt);
  }

  const digest = hash(bytes);
  const systemSlug = input.system.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "crm";
  return {
    schemaVersion: 1,
    capturedAt,
    sourceRef: "crm-export://" + systemSlug + "/" + input.asOf.slice(0, 10) + "/" + digest,
    system: input.system,
    currency: "KZT",
    attributionWindowDays: windowDays,
    qualifiedLeadCount: input.records.length,
    revenuePerQualifiedLeadSamples: samples
  };
}

function writeReport({ input, output }) {
  if (typeof output !== "string" || !output.trim()) fail("X18_COMMERCIAL_OUTPUT_REQUIRED", "Output path is required");
  const loaded = readInput(input);
  const report = normalizeExport(loaded.value, loaded.bytes);
  const target = path.resolve(output);
  const parent = path.dirname(target);
  if (fs.realpathSync(parent) !== parent) fail("X18_COMMERCIAL_OUTPUT_UNSAFE", "Output parent contains symlink components");
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + "\n");
  const descriptor = fs.openSync(target, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
  try {
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  return {
    status: "COMMERCIAL_EVIDENCE_CREATED",
    output: target,
    sha256: hash(bytes),
    inputSha256: hash(loaded.bytes),
    qualifiedLeadCount: report.qualifiedLeadCount,
    attributionWindowDays: report.attributionWindowDays,
    zeroRevenueLeadCount: report.revenuePerQualifiedLeadSamples.filter(value => value === 0).length,
    currency: report.currency
  };
}

function parseArgs(argv) {
  const args = {};
  const allowed = new Set(["--input", "--out"]);
  for (let index = 2; index < argv.length; index += 2) {
    const key = argv[index], value = argv[index + 1];
    if (!value || !allowed.has(key) || Object.hasOwn(args, key)) {
      fail("X18_COMMERCIAL_ARGS_INVALID", "Invalid or duplicate command-line argument");
    }
    args[key] = value;
  }
  if (!args["--input"] || !args["--out"]) fail("X18_COMMERCIAL_ARGS_REQUIRED", "--input and --out are required");
  return args;
}

function main(argv = process.argv) {
  try {
    const args = parseArgs(argv);
    const result = writeReport({
      input: args["--input"],
      output: args["--out"],
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return 0;
  } catch (error) {
    process.stderr.write((error.code || "X18_COMMERCIAL_ERROR") + ": " + error.message + "\n");
    return 64;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = { normalizeExport, readInput, writeReport, main };
