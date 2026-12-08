"use strict";

const prototype = require("./vendor/accname-prototype");
const { createComputationContext } = require("./computation-context");

const UPSTREAM_VERSION = "2.64";
const UPSTREAM_SOURCE = "WhatSock/w3c-alternative-text-computation";
const UPSTREAM_BLOB = "4eb5edaf2d29033ce897f81ea5cb44c857897704";

function computeAccessibleName(node, options = {}) {
  const document = options.document || (node && node.ownerDocument);
  if (!document) {
    return { name: "", desc: "", error: "document_required", version: UPSTREAM_VERSION };
  }

  let result;
  try {
    const computationContext = createComputationContext(node, document);
    result = prototype.calcNames(node, null, false, { document: computationContext });
  } catch (error) {
    return { name: "", desc: "", error: String(error && error.message || error), version: UPSTREAM_VERSION };
  }
  if (!result || result.error) {
    return {
      name: "",
      desc: "",
      error: result && result.error ? String(result.error.message || result.error) : "prototype_no_result",
      version: UPSTREAM_VERSION
    };
  }

  return {
    name: String(result.name || ""),
    desc: String(result.desc || ""),
    error: "",
    version: UPSTREAM_VERSION,
    source: UPSTREAM_SOURCE,
    sourceBlob: UPSTREAM_BLOB
  };
}

module.exports = {
  computeAccessibleName,
  upstreamVersion: UPSTREAM_VERSION,
  upstreamSource: UPSTREAM_SOURCE,
  upstreamBlob: UPSTREAM_BLOB
};
