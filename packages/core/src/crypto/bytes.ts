// Small byte helpers shared by the pure-TS crypto. No dependencies; TextEncoder
// is a Web standard present in Node and browsers and is deterministic.

const HEX = "0123456789abcdef";
const utf8Encoder = new TextEncoder();

/** UTF-8 encode a string to bytes (deterministic, standard). */
export const utf8 = (s: string): Uint8Array => utf8Encoder.encode(s);

/** Lower-case hex string of the given bytes. */
export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    out += HEX[b >>> 4]! + HEX[b & 0x0f]!;
  }
  return out;
}

/** Parse a hex string (optionally `0x`/`sha256:`-prefixed) into bytes. */
export function fromHex(hex: string): Uint8Array {
  let h = hex.trim();
  if (h.startsWith("0x")) h = h.slice(2);
  const colon = h.indexOf(":");
  if (colon !== -1) h = h.slice(colon + 1);
  if (h.length % 2 !== 0) throw new Error(`fromHex: odd-length hex string (${h.length})`);
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(h.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) throw new Error(`fromHex: invalid hex at byte ${i}`);
    out[i] = byte;
  }
  return out;
}

/** Concatenate byte arrays into one. */
export function concat(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Constant-time-ish equality for two byte arrays (length + value). */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}
