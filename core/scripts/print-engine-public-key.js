"use strict";

require("dotenv").config();
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const inline = process.env.CORE_ENGINE_ED25519_PRIVATE_KEY || "";
const file = process.env.CORE_ENGINE_ED25519_PRIVATE_KEY_FILE || "";
const pem = String(inline || (file ? fs.readFileSync(path.resolve(file), "utf8") : "")).replace(/\\n/g, "\n").trim();
if (!pem) {
  console.error("Set CORE_ENGINE_ED25519_PRIVATE_KEY_FILE or CORE_ENGINE_ED25519_PRIVATE_KEY");
  process.exit(1);
}
const privateKey = crypto.createPrivateKey(pem);
if (privateKey.asymmetricKeyType !== "ed25519") {
  console.error("Core Engine signing key must be Ed25519");
  process.exit(1);
}
const der = crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" });
console.log(der.subarray(-32).toString("base64url"));
