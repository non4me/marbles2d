// Sanity contract for simulateRound on the demo course: a well-formed Recording,
// a flowing race (every ball reaches the bottom — no stalls), an outcome that
// genuinely depends on the seed, and a coarse fairness check (no ball wins every
// race). This is NOT the rigorous EV-balance probe — that is M4/M8 with the bias
// tool; this only guards the obvious "the engine produces a valid, varied,
// non-rigged race" floor that M3's browser demo depends on.

import { describe, it, expect } from "vitest";
import {
  simulateRound,
  buildDemoCourse,
  DEMO_BALLS,
  DEFAULT_CONSTANTS,
  type SimulateParams,
  type SeedTriple,
  type Recording,
} from "../index.js";

const seedFor = (nonce: number): SeedTriple => ({
  serverSeed: new Uint8Array(32).map((_, i) => (i * 31 + 7) & 0xff),
  clientSeed: "pool:demo:2026-06-07",
  nonce,
});

const run = (nonce: number): Recording =>
  simulateRound({
    roundId: `round-${nonce}`,
    poolId: "demo",
    course: buildDemoCourse(),
    balls: DEMO_BALLS,
    seed: seedFor(nonce),
  } satisfies SimulateParams);

const N = DEMO_BALLS.length;

describe("simulateRound: well-formed result", () => {
  it("result.order is a permutation of every ball id, exactly once", () => {
    for (let nonce = 0; nonce < 20; nonce++) {
      const { order } = run(nonce).result;
      expect(order).toHaveLength(N);
      expect([...order].sort((a, b) => a - b)).toEqual(DEMO_BALLS.map((b) => b.id));
    }
  });

  it("finish times are non-decreasing along the finishing order", () => {
    for (let nonce = 0; nonce < 20; nonce++) {
      const { finishTimesMs } = run(nonce).result;
      for (let k = 1; k < finishTimesMs.length; k++) {
        expect(finishTimesMs[k]!).toBeGreaterThanOrEqual(finishTimesMs[k - 1]!);
      }
    }
  });

  it("the recording carries the commitment and hides the server seed by default", () => {
    const rec = run(0);
    expect(rec.provablyFair.commitment).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(rec.provablyFair.serverSeed).toBeNull();
    expect(rec.provablyFair.clientSeed).toBe("pool:demo:2026-06-07");
    expect(rec.course.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("revealSeed exposes the server seed for post-round verification", () => {
    const rec = simulateRound({
      roundId: "r",
      poolId: "demo",
      course: buildDemoCourse(),
      balls: DEMO_BALLS,
      seed: seedFor(0),
      revealSeed: true,
    });
    expect(rec.provablyFair.serverSeed).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("simulateRound: the race flows", () => {
  it("every ball finishes NATURALLY (no forceFinish) across many seeds", () => {
    const cap = DEFAULT_CONSTANTS.maxRaceMs;
    for (let nonce = 0; nonce < 100; nonce++) {
      const { finishTimesMs } = run(nonce).result;
      // A forceFinish stamps maxRaceMs; a flowing course never reaches it.
      expect(Math.max(...finishTimesMs)).toBeLessThan(cap);
    }
  });

  it("snapshot frames advance monotonically in time and keep every ball", () => {
    const rec = run(0);
    expect(rec.frames.length).toBeGreaterThan(1);
    for (let k = 1; k < rec.frames.length; k++) {
      expect(rec.frames[k]!.t).toBeGreaterThanOrEqual(rec.frames[k - 1]!.t);
      expect(rec.frames[k]!.balls).toHaveLength(N);
    }
  });
});

describe("simulateRound: varied and not rigged", () => {
  it("produces a spread of winners — no single ball wins every race", () => {
    const wins = new Array<number>(N).fill(0);
    const races = 120;
    for (let nonce = 0; nonce < races; nonce++) wins[run(nonce).result.order[0]!]++;
    const winners = wins.filter((w) => w > 0).length;
    // Several different balls win (the demo cascade mixes), and none dominates
    // outright. Tight EV-balance is M8; this only rules out a stuck/rigged course.
    expect(winners).toBeGreaterThanOrEqual(5);
    expect(Math.max(...wins)).toBeLessThan(races); // nobody wins 100%
  });
});
