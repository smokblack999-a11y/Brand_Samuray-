"use strict";

function assertUnicode(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw new TypeError("DPP_CANONICAL_INVALID_UNICODE");
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new TypeError("DPP_CANONICAL_INVALID_UNICODE");
    }
  }
}

function canonicalize(value, seen = new Set()) {
  if (value === null) return "null";
  if (typeof value === "string") {
    assertUnicode(value);
    return JSON.stringify(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("DPP_CANONICAL_INVALID_NUMBER");
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (typeof value !== "object") throw new TypeError("DPP_CANONICAL_UNSUPPORTED_TYPE");
  if (seen.has(value)) throw new TypeError("DPP_CANONICAL_CYCLE");
  seen.add(value);
  let result;
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length ||
        Object.keys(value).some(key => !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length)) {
      throw new TypeError("DPP_CANONICAL_INVALID_ARRAY_PROPERTIES");
    }
    const parts = [];
    for (let i = 0; i < value.length; i += 1) {
      if (!Object.hasOwn(value, i)) throw new TypeError("DPP_CANONICAL_SPARSE_ARRAY");
      const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
      if (!descriptor || !Object.hasOwn(descriptor, "value")) throw new TypeError("DPP_CANONICAL_ACCESSOR");
      parts.push(canonicalize(descriptor.value, seen));
    }
    result = `[${parts.join(",")}]`;
  } else {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new TypeError("DPP_CANONICAL_NON_PLAIN_OBJECT");
    if (Object.getOwnPropertySymbols(value).length) throw new TypeError("DPP_CANONICAL_SYMBOL_KEY");
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      assertUnicode(key);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, "value")) throw new TypeError("DPP_CANONICAL_ACCESSOR");
      parts.push(`${JSON.stringify(key)}:${canonicalize(descriptor.value, seen)}`);
    }
    result = `{${parts.join(",")}}`;
  }
  seen.delete(value);
  return result;
}

module.exports = { canonicalize };
