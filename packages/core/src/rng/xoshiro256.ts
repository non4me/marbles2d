// xoshiro256** (Blackman & Vigna, 2018) — the kernel's only source of
// randomness. Seeded from the 32-byte composite seed; period 2^256 − 1; passes
// every known statistical test suite; ~50 lines for a cert lab to review.
//
// Determinism notes (cert-critical):
//  - State is 4×u64. The 32-byte seed is unpacked LITTLE-ENDIAN into the four
//    words (frozen convention; the verifier must match it byte-for-byte).
//  - All u64 arithmetic is via BigInt masked to 64 bits, so it is bitwise-
//    identical on every engine and CPU (no float, no FMA).
//  - One instance per round; every draw is taken in a fixed, documented order
//    by the caller (track-gen → ball spawns → obstacle phase). Draw order is
//    part of the contract — see IMPLEMENTATION-PLAN.md §5.1.
//  - nextInt uses rejection sampling to be unbiased; the rejection rule is the
//    usual cross-impl drift site, so it is pinned by reference vectors.

const MASK = (1n << 64n) - 1n;
const TWO64 = 1n << 64n;
const POW_2_NEG_53 = 2 ** -53; // exact

const rotl = (x: bigint, k: bigint): bigint => ((x << k) | (x >> (64n - k))) & MASK;

export class Xoshiro256ss {
  private readonly s: BigUint64Array;

  /** Seed with exactly 32 bytes (the composite seed). */
  constructor(seed: Uint8Array) {
    if (seed.length !== 32) {
      throw new Error(`xoshiro256** seed must be 32 bytes, got ${seed.length}`);
    }
    const dv = new DataView(seed.buffer, seed.byteOffset, seed.byteLength);
    const s = new BigUint64Array(4);
    // Frozen byte-unpack: little-endian, four consecutive u64s.
    s[0] = dv.getBigUint64(0, true);
    s[1] = dv.getBigUint64(8, true);
    s[2] = dv.getBigUint64(16, true);
    s[3] = dv.getBigUint64(24, true);
    // All-zero state is degenerate (xoshiro stays stuck at 0). A 32-byte HMAC
    // output is never all-zero in practice, but the behaviour must be DEFINED:
    // fall back to a fixed splitmix64-derived nonzero state.
    if (s[0] === 0n && s[1] === 0n && s[2] === 0n && s[3] === 0n) {
      let z = 0n;
      for (let i = 0; i < 4; i++) {
        z = (z + 0x9e3779b97f4a7c15n) & MASK;
        let x = z;
        x = ((x ^ (x >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
        x = ((x ^ (x >> 27n)) * 0x94d049bb133111ebn) & MASK;
        s[i] = x ^ (x >> 31n);
      }
    }
    this.s = s;
  }

  /** Next raw 64-bit value (the canonical xoshiro256** `next()`). */
  nextU64(): bigint {
    const s = this.s;
    const result = (rotl((s[1]! * 5n) & MASK, 7n) * 9n) & MASK;
    const t = (s[1]! << 17n) & MASK;
    s[2]! ^= s[0]!;
    s[3]! ^= s[1]!;
    s[1]! ^= s[2]!;
    s[0]! ^= s[3]!;
    s[2]! ^= t;
    s[3]! = rotl(s[3]!, 45n);
    return result;
  }

  /**
   * Uniform double in [0, 1). Uses the top 53 bits (portable: a shift and a
   * multiply by an exact power of two — no transcendental).
   */
  nextFloat01(): number {
    return Number(this.nextU64() >> 11n) * POW_2_NEG_53;
  }

  /**
   * Unbiased integer in [minInclusive, maxExclusive). Rejection-sampled: the top
   * (2^64 mod range) raw values are discarded so the modulo is exactly uniform.
   * This rejection rule is frozen and vector-pinned.
   */
  nextInt(minInclusive: number, maxExclusive: number): number {
    const range = BigInt(maxExclusive - minInclusive);
    if (range <= 0n) {
      throw new Error(`nextInt: empty range [${minInclusive}, ${maxExclusive})`);
    }
    const limit = TWO64 - (TWO64 % range); // largest multiple of range ≤ 2^64
    let x = this.nextU64();
    while (x >= limit) x = this.nextU64();
    return minInclusive + Number(x % range);
  }

  /** Uniform double in [min, max). */
  nextRange(min: number, max: number): number {
    return min + this.nextFloat01() * (max - min);
  }
}
