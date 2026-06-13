import { describe, it, expect } from "vitest";
import { Xoshiro256ss } from "./xoshiro256.js";

// A 32-byte seed that unpacks little-endian to state {1, 2, 3, 4} — the standard
// xoshiro256** test state. Expected outputs cross-checked against an independent
// reference implementation (and out[0]=11520 is hand-derivable: rotl(2*5,7)*9).
const seed1234 = new Uint8Array([
  1, 0, 0, 0, 0, 0, 0, 0,
  2, 0, 0, 0, 0, 0, 0, 0,
  3, 0, 0, 0, 0, 0, 0, 0,
  4, 0, 0, 0, 0, 0, 0, 0,
]);
const EXPECTED = [
  11520n,
  0n,
  1509978240n,
  1215971899390074240n,
  1216172134540287360n,
  607988272756665600n,
];

describe("Xoshiro256ss", () => {
  it("matches canonical reference vectors (state {1,2,3,4})", () => {
    const rng = new Xoshiro256ss(seed1234);
    for (const want of EXPECTED) expect(rng.nextU64()).toBe(want);
  });

  it("is reproducible: same seed → identical sequence", () => {
    const a = new Xoshiro256ss(seed1234);
    const b = new Xoshiro256ss(seed1234);
    for (let i = 0; i < 100; i++) expect(a.nextU64()).toBe(b.nextU64());
  });

  it("rejects a non-32-byte seed", () => {
    expect(() => new Xoshiro256ss(new Uint8Array(16))).toThrow();
  });

  it("all-zero seed falls back to a defined nonzero state (no stuck-at-zero)", () => {
    const rng = new Xoshiro256ss(new Uint8Array(32));
    const draws = [rng.nextU64(), rng.nextU64(), rng.nextU64()];
    expect(draws.some((d) => d !== 0n)).toBe(true);
    // deterministic fallback: same all-zero seed → same sequence
    const rng2 = new Xoshiro256ss(new Uint8Array(32));
    expect(rng2.nextU64()).toBe(draws[0]);
  });

  it("nextFloat01 stays in [0, 1)", () => {
    const rng = new Xoshiro256ss(seed1234);
    for (let i = 0; i < 10_000; i++) {
      const f = rng.nextFloat01();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
    }
  });

  it("nextInt is in-range, deterministic, and covers the range", () => {
    const rng = new Xoshiro256ss(seed1234);
    const seen = new globalThis.Set<number>();
    for (let i = 0; i < 20_000; i++) {
      const v = rng.nextInt(3, 11); // [3, 11)
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThan(11);
      expect(Number.isInteger(v)).toBe(true);
      seen.add(v);
    }
    expect(seen.size).toBe(8); // every value in [3,11) observed
    expect(() => rng.nextInt(5, 5)).toThrow(); // empty range
  });

  it("nextInt rough uniformity (chi-square sanity)", () => {
    const rng = new Xoshiro256ss(seed1234);
    const n = 8;
    const counts = new Array<number>(n).fill(0);
    const draws = 80_000;
    for (let i = 0; i < draws; i++) counts[rng.nextInt(0, n)]!++;
    const expected = draws / n;
    let chi = 0;
    for (const c of counts) chi += ((c - expected) * (c - expected)) / expected;
    // 7 dof, p≈0.001 critical ≈ 24.3 — extremely loose sanity bound, not a real PRNG test.
    expect(chi).toBeLessThan(24.3);
  });
});
