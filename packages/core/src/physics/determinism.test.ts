// The determinism GATE — M2's reason to exist. The whole provably-fair claim
// rests on: identical inputs ⇒ byte-identical Recording, every time, on every
// machine. These tests pin the "every time / no hidden state" half locally; the
// cross-machine/cross-engine half is the frozen golden vector (test-vectors) plus
// the FMA/amd64 CI gate. If any of these go red, the simulator is no longer a
// function of its seed and the fairness guarantee is void — treat it as a P0.

import { describe, it, expect } from "vitest";
import {
  simulateRound,
  recordingHash,
  buildDemoCourse,
  DEMO_BALLS,
  DEFAULT_CONSTANTS,
  type SimulateParams,
  type CourseDesc,
  type SeedTriple,
} from "../index.js";

// A 32-byte server seed derived from a byte pattern (no Math.random in tests that
// pin determinism — the seed itself must be reproducible).
const serverSeedFrom = (base: number): Uint8Array =>
  new Uint8Array(32).map((_, i) => (i * 31 + base) & 0xff);

const seedFor = (nonce: number, base = 7): SeedTriple => ({
  serverSeed: serverSeedFrom(base),
  clientSeed: "pool:demo:2026-06-07",
  nonce,
});

const paramsFor = (nonce: number, course = buildDemoCourse()): SimulateParams => ({
  roundId: `round-${nonce}`,
  poolId: "demo",
  course,
  balls: DEMO_BALLS,
  seed: seedFor(nonce),
});

describe("determinism: repeat-stability", () => {
  it("same inputs ⇒ byte-identical recording across repeated runs", () => {
    const p = paramsFor(1);
    const first = recordingHash(simulateRound(p));
    for (let rep = 0; rep < 6; rep++) {
      expect(recordingHash(simulateRound(p))).toBe(first);
    }
  });

  it("holds across many distinct seeds (each seed maps to a stable hash)", () => {
    for (let nonce = 0; nonce < 40; nonce++) {
      const p = paramsFor(nonce);
      const a = recordingHash(simulateRound(p));
      const b = recordingHash(simulateRound(p));
      expect(b).toBe(a);
    }
  });

  it("carries NO mutable state between runs (run order cannot change a result)", () => {
    // Hash every seed forwards, then again backwards. If any per-run buffer leaked
    // between simulateRound() calls, the backward pass would diverge.
    const nonces = Array.from({ length: 24 }, (_, i) => i);
    const forward = new Map<number, string>();
    for (const n of nonces) forward.set(n, recordingHash(simulateRound(paramsFor(n))));
    for (const n of [...nonces].reverse()) {
      expect(recordingHash(simulateRound(paramsFor(n)))).toBe(forward.get(n));
    }
  });
});

describe("determinism: the seed actually drives the outcome", () => {
  it("different seeds generally produce different recordings", () => {
    const hashes = new Set<string>();
    for (let nonce = 0; nonce < 24; nonce++) hashes.add(recordingHash(simulateRound(paramsFor(nonce))));
    // Not all 24 need differ, but a deterministic-yet-seed-sensitive engine must
    // produce many distinct recordings (a constant hash would mean the seed is ignored).
    expect(hashes.size).toBeGreaterThan(18);
  });

  it("the same composite seed reached two ways yields the same recording", () => {
    // clientSeed + nonce are the public inputs; rebuilding the identical triple
    // must reproduce the race bit-for-bit (verifier re-derivation path).
    const a = simulateRound(paramsFor(5));
    const b = simulateRound({
      roundId: "round-5",
      poolId: "demo",
      course: buildDemoCourse(),
      balls: DEMO_BALLS,
      seed: { serverSeed: serverSeedFrom(7), clientSeed: "pool:demo:2026-06-07", nonce: 5 },
    });
    expect(recordingHash(b)).toBe(recordingHash(a));
    expect(b.result.order).toEqual(a.result.order);
  });
});

// A sealed box whose finish line sits BELOW a solid floor: no ball can ever cross
// it, so every round must end via the forceFinish containment path. A short
// maxRaceMs keeps the test fast.
function buildContainmentCourse(): CourseDesc {
  return {
    id: "containment_box",
    version: 1,
    bounds: { width: 400, height: 600 },
    gravity: { x: 0, y: 980 },
    ballRadius: 12,
    spawns: [
      { x: 120, y: 40 }, { x: 200, y: 40 }, { x: 280, y: 40 }, { x: 160, y: 40 },
    ],
    spawn: { xJitter: 20, vxJitter: 60, vy0: 60 },
    finishY: 590, // below the floor at y=360 — unreachable
    colliders: [
      { kind: "segment", a: { x: 40, y: 0 }, b: { x: 40, y: 600 }, restitution: 0.5, friction: 0.05 },
      { kind: "segment", a: { x: 360, y: 0 }, b: { x: 360, y: 600 }, restitution: 0.5, friction: 0.05 },
      { kind: "segment", a: { x: 40, y: 360 }, b: { x: 360, y: 360 }, restitution: 0.4, friction: 0.1 }, // floor
    ],
    obstacles: [],
  };
}

describe("determinism: forced-finish containment", () => {
  const constants = { ...DEFAULT_CONSTANTS, maxRaceMs: 1500 };
  const make = (nonce: number): SimulateParams => ({
    roundId: `box-${nonce}`,
    poolId: "box",
    course: buildContainmentCourse(),
    balls: [0, 1, 2, 3].map((id) => ({ id, ballDef: `b${id}` })),
    seed: seedFor(nonce),
    constants,
  });

  it("never finishes naturally, yet still yields a COMPLETE deterministic permutation", () => {
    const rec = simulateRound(make(0));
    const sorted = [...rec.result.order].sort((a, b) => a - b);
    expect(sorted).toEqual([0, 1, 2, 3]); // every ball placed exactly once
    // A single forceFinish stamp shared by all balls ⇒ nothing crossed naturally.
    // (The stamp is tSec*1000 accumulated over the loop, so it's ≈ — not === — the cap.)
    const uniqueTimes = new Set(rec.result.finishTimesMs);
    expect(uniqueTimes.size).toBe(1);
    expect(Math.abs([...uniqueTimes][0]! - constants.maxRaceMs)).toBeLessThan(10);
  });

  it("the containment ordering is stable across repeats", () => {
    const h = recordingHash(simulateRound(make(3)));
    for (let rep = 0; rep < 4; rep++) expect(recordingHash(simulateRound(make(3)))).toBe(h);
  });
});

describe("determinism: moving obstacles", () => {
  it("a course whose pendulum is actually struck is still bit-stable", () => {
    // Find a seed that produces obstacle_hit events, then assert repeat-stability
    // on it — proving the time-parameterised bob path is deterministic too.
    let hit = -1;
    for (let nonce = 0; nonce < 50 && hit < 0; nonce++) {
      const rec = simulateRound(paramsFor(nonce));
      if (rec.events.some((e) => e.type === "obstacle_hit")) hit = nonce;
    }
    expect(hit).toBeGreaterThanOrEqual(0); // the demo pendulum is reachable
    const p = paramsFor(hit);
    const h = recordingHash(simulateRound(p));
    for (let rep = 0; rep < 4; rep++) expect(recordingHash(simulateRound(p))).toBe(h);
  });
});
