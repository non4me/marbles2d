// The fairness probe must correctly CHARACTERISE courses — that's what lets the
// content pipeline trust its verdict. We pin it against two courses with known
// behaviour: the demo cascade (flows, every ball can win) and a sealed box (never
// flows). We deliberately do NOT assert the demo is perfectly balanced — it isn't
// yet (positional edge-bias, fixed in M8); the probe's job here is to MEASURE
// that, and we assert the measurement is sane and self-consistent.

import { describe, it, expect } from "vitest";
import {
  fairnessReport,
  assessFairness,
  buildDemoCourse,
  DEMO_BALLS,
  DEFAULT_CONSTANTS,
  type CourseDesc,
  type DistributionParams,
} from "../index.js";

const serverSeed = new Uint8Array(32).map((_, i) => (i * 31 + 7) & 0xff);
const demoParams = (runs: number): DistributionParams => ({
  course: buildDemoCourse(),
  balls: DEMO_BALLS,
  serverSeed,
  clientSeed: "pool:demo:2026-06-07",
  runs,
});

describe("fairnessReport: internal consistency", () => {
  it("win counts sum to the number of rounds; shares are well-formed", () => {
    const r = fairnessReport(demoParams(80));
    expect(r.wins.reduce((a, b) => a + b, 0)).toBe(80);
    expect(r.ballCount).toBe(DEMO_BALLS.length);
    expect(r.idealShare).toBeCloseTo(1 / DEMO_BALLS.length, 12);
    expect(r.maxShare).toBeGreaterThanOrEqual(r.minShare);
    // biasIndex is the luckiest share over the fair share.
    expect(r.biasIndex).toBeCloseTo(r.maxShare / r.idealShare, 9);
  });

  it("is itself deterministic (same inputs ⇒ same report)", () => {
    const a = fairnessReport(demoParams(40));
    const b = fairnessReport(demoParams(40));
    expect(b.wins).toEqual(a.wins);
    expect(b.chiSquare).toBe(a.chiSquare);
  });
});

describe("fairnessReport: the demo course flows and is contested", () => {
  it("flows ~always (no stalls) and every ball can win", () => {
    const r = fairnessReport(demoParams(120));
    expect(r.flowRate).toBeGreaterThan(0.98); // chevron cascade finishes naturally
    expect(r.everyBallWins).toBe(true);
    // honest: there IS positional bias today — assert it's measurable but not absurd
    // (no single ball wins everything). Tight balance is M8.
    expect(r.biasIndex).toBeGreaterThan(1); // not perfectly flat (documents the bias)
    expect(r.maxShare).toBeLessThan(0.6); // ...but nobody runs away with it
  });
});

// A sealed box (finish line below a solid floor) — no ball ever finishes.
function buildBoxCourse(): CourseDesc {
  return {
    id: "box",
    version: 1,
    bounds: { width: 400, height: 600 },
    gravity: { x: 0, y: 980 },
    ballRadius: 12,
    spawns: [{ x: 120, y: 40 }, { x: 200, y: 40 }, { x: 280, y: 40 }],
    spawn: { xJitter: 20, vxJitter: 60, vy0: 60 },
    finishY: 590,
    colliders: [
      { kind: "segment", a: { x: 40, y: 0 }, b: { x: 40, y: 600 }, restitution: 0.5, friction: 0.05 },
      { kind: "segment", a: { x: 360, y: 0 }, b: { x: 360, y: 600 }, restitution: 0.5, friction: 0.05 },
      { kind: "segment", a: { x: 40, y: 360 }, b: { x: 360, y: 360 }, restitution: 0.4, friction: 0.1 },
    ],
    obstacles: [],
  };
}

describe("assessFairness: verdicts", () => {
  it("FAILS a course that never flows (sealed box)", () => {
    const verdict = assessFairness({
      course: buildBoxCourse(),
      balls: [0, 1, 2].map((id) => ({ id, ballDef: `b${id}` })),
      serverSeed,
      clientSeed: "pool:box:2026-06-07",
      runs: 8,
      constants: { ...DEFAULT_CONSTANTS, maxRaceMs: 1200 },
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons.join(" ")).toMatch(/flow too low/);
    expect(verdict.report.flowRate).toBe(0);
  });

  it("a generous threshold lets the (flowing) demo course pass", () => {
    const verdict = assessFairness(demoParams(120), {
      maxBiasIndex: 5, // intentionally loose: this test checks the flow/coverage gates,
      minFlowRate: 0.98, //  not tight EV-balance (that bar is M8)
      requireEveryBallWins: true,
    });
    expect(verdict.report.flowRate).toBeGreaterThan(0.98);
    expect(verdict.ok).toBe(true);
  });
});
