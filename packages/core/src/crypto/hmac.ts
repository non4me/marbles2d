// HMAC-SHA256 (RFC 2104), pure TypeScript over the local sha256. Used to derive
// the per-round composite seed from the secret server_seed. Verified against the
// RFC 4231 test vectors in hmac.test.ts.

import { sha256 } from "./sha256.js";
import { concat } from "./bytes.js";

const BLOCK = 64; // SHA-256 block size in bytes

/** HMAC-SHA256(key, message) → 32 bytes. */
export function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array {
  // Keys longer than the block are hashed down first; shorter keys are zero-padded.
  const k0 = new Uint8Array(BLOCK);
  k0.set(key.length > BLOCK ? sha256(key) : key);

  const ipad = new Uint8Array(BLOCK);
  const opad = new Uint8Array(BLOCK);
  for (let i = 0; i < BLOCK; i++) {
    ipad[i] = k0[i]! ^ 0x36;
    opad[i] = k0[i]! ^ 0x5c;
  }

  const inner = sha256(concat(ipad, message));
  return sha256(concat(opad, inner));
}
