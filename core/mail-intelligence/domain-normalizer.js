"use strict";

const { domainToASCII } = require("node:url");
const { isIP } = require("node:net");

function normalizeDomain(input) {
  if (typeof input !== "string") {
    const error = new Error("domain must be a string");
    error.code = "INVALID_DOMAIN";
    throw error;
  }
  const value = input.trim().replace(/\.$/, "");
  if (!value || value.length > 253 || /[\s/@:#?*\\]/.test(value) || value.includes("://")) {
    const error = new Error("domain must be a bare DNS hostname");
    error.code = "INVALID_DOMAIN";
    throw error;
  }
  const ascii = domainToASCII(value).toLowerCase();
  if (!ascii || ascii.length > 253 || isIP(ascii)) {
    const error = new Error("domain must be a valid DNS hostname, not an IP address");
    error.code = "INVALID_DOMAIN";
    throw error;
  }
  const labels = ascii.split(".");
  if (labels.length < 2 || labels.some(label =>
    !label || label.length > 63 ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)
  )) {
    const error = new Error("domain must contain valid DNS labels and a public suffix");
    error.code = "INVALID_DOMAIN";
    throw error;
  }
  return ascii;
}

module.exports = { normalizeDomain };
