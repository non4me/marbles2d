// Canonical serialization → the byte-stable preimage that everything is hashed
// over. JSON.stringify alone is NOT canonical: object key order follows
// insertion order. So we recursively sort keys; arrays keep their order; numbers
// use JSON's Number→String (which the ECMAScript spec mandates is identical on
// every engine); non-finite numbers are rejected (a NaN in a recording is a sim
// bug, and JSON would silently turn it into null). This is the recording-byte-
// stability guarantee the verifier and the determinism gate depend on.

import { sha256 } from "../crypto/sha256.js";
import { utf8, toHex } from "../crypto/bytes.js";

function ser(v: unknown): string {
  if (v === null || v === undefined) return "null";
  const t = typeof v;
  if (t === "number") {
    if (!Number.isFinite(v as number)) {
      throw new Error("canonicalize: non-finite number (NaN/Infinity) — simulation bug");
    }
    return JSON.stringify(v);
  }
  if (t === "boolean") return v ? "true" : "false";
  if (t === "string") return JSON.stringify(v);
  if (Array.isArray(v)) {
    let out = "[";
    for (let i = 0; i < v.length; i++) out += (i ? "," : "") + ser(v[i]);
    return out + "]";
  }
  if (t === "object") {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    let out = "{";
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!;
      out += (i ? "," : "") + JSON.stringify(k) + ":" + ser(obj[k]);
    }
    return out + "}";
  }
  throw new Error(`canonicalize: unsupported type ${t}`);
}

/** Byte-stable canonical JSON string for `value`. */
export const canonicalize = (value: unknown): string => ser(value);

/** `sha256:<hex>` over the canonical bytes of `value`. */
export const canonicalHash = (value: unknown): string =>
  "sha256:" + toHex(sha256(utf8(canonicalize(value))));
