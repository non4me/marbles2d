// Track generation (spec 07): the generator composes a flowing course from the
// segment library DETERMINISTICALLY, the compiler lays segments end to end, and the
// two validators report solo + assembled fairness. These tests pin the contract
// (same seed ⇒ same track), the structural invariants (role order, compatible
// seams, spawn fan), and that a generated course actually flows.

import { describe, it, expect } from "vitest";
import { Xoshiro256ss } from "../rng/xoshiro256.js";
import { courseHash } from "../physics/simulate.js";
import type { BallSpawnInfo } from "../schemas/types.js";
import {
  GENERATED_POOL,
  GENERATED_SEGMENTS,
  buildGeneratedRegistry,
} from "../fixtures/trackSegments.js";
import { DEMO_OBSTACLES } from "../fixtures/demoContent.js";
import { isCompatible } from "./ports.js";
import { pickWeighted, pickRandom, scoreCandidate, type AssemblyView, type Candidate } from "./score.js";
import { generateTrack, deriveTrackgenSeed } from "./generate.js";
import { compileTrack, instanceToObstacle, translateCollider, type PlacedSegment } from "./compile.js";
import { validateSegmentDistribution } from "./validateSegment.js";
import { validateTrack } from "./validateTrack.js";

const registry = buildGeneratedRegistry();
const pool = GENERATED_POOL;
const CLIENT = `pool:${pool.id}:2026-06-07`;
const balls = (): BallSpawnInfo[] => pool.balls.slice(0, pool.ballCount).map((ballDef, id) => ({ id, ballDef }));
const segOf = (id: string) => GENERATED_SEGMENTS.find((s) => s.id === id)!;
const seed32 = (fill: number) => new Uint8Array(32).fill(fill);

describe("port compatibility (spec 07)", () => {
  const start = segOf("seg_start_fan");
  const mid = segOf("seg_mid_pins");
  it("accepts aligned, similar-width, overlapping-envelope ports", () => {
    expect(isCompatible(start.ports.out[0]!, mid.ports.in[0]!)).toBe(true);
  });
  it("rejects opposed headings", () => {
    const flipped = { ...mid.ports.in[0]!, direction: { x: 0, y: -1 } };
    expect(isCompatible(start.ports.out[0]!, flipped)).toBe(false);
  });
  it("rejects a width mismatch beyond the threshold", () => {
    const narrow = { ...mid.ports.in[0]!, width: 10 };
    expect(isCompatible(start.ports.out[0]!, narrow)).toBe(false);
  });
  it("rejects disjoint velocity envelopes", () => {
    const tooFast = { ...mid.ports.in[0]!, velocityEnvelope: { min: 5000, max: 9000 } };
    expect(isCompatible(start.ports.out[0]!, tooFast)).toBe(false);
  });
});

describe("weighted selection is deterministic", () => {
  it("pickWeighted/pickRandom give the same sequence from the same seed", () => {
    const scored = [
      { id: "a", score: 1 }, { id: "b", score: 5 }, { id: "c", score: 2 },
    ];
    const seqA: string[] = [];
    const seqB: string[] = [];
    const rngA = new Xoshiro256ss(seed32(9));
    const rngB = new Xoshiro256ss(seed32(9));
    for (let i = 0; i < 20; i++) {
      seqA.push(pickWeighted(rngA, scored).id);
      seqB.push(pickWeighted(rngB, scored).id);
    }
    expect(seqA).toEqual(seqB);
    // the heaviest-weighted option should dominate a long run.
    expect(seqA.filter((x) => x === "b").length).toBeGreaterThan(seqA.filter((x) => x === "a").length);
  });
  it("pickRandom is uniform-ish and in range", () => {
    const rng = new Xoshiro256ss(seed32(4));
    for (let i = 0; i < 50; i++) expect(["x", "y", "z"]).toContain(pickRandom(rng, ["x", "y", "z"]));
  });
});

describe("scoreCandidate (spec 07 scoring)", () => {
  const mid = segOf("seg_mid_pins");
  const cand: Candidate = { seg: mid, inPort: mid.ports.in[0]! };
  const fixedRng = () => new Xoshiro256ss(seed32(1));
  it("penalises a just-used segment via recency damping", () => {
    const fresh: AssemblyView = { recentIds: [], recentThemes: new Set(), chaosSum: 4, segmentCount: 2 };
    const repeat: AssemblyView = { recentIds: [mid.id, mid.id], recentThemes: new Set(mid.tags.themes), chaosSum: 4, segmentCount: 2 };
    const sFresh = scoreCandidate(cand, fresh, 5, fixedRng());
    const sRepeat = scoreCandidate(cand, repeat, 5, fixedRng());
    expect(sRepeat).toBeLessThan(sFresh); // same rng draw, lower only because of recency
  });
});

describe("generateTrack determinism + structure", () => {
  const gen = (nonce: number) =>
    generateTrack({ seed: deriveTrackgenSeed(seed32(7), CLIENT, nonce), pool, registry });

  it("same seed ⇒ identical track (ids + geometry hash)", () => {
    const a = gen(5);
    const b = gen(5);
    expect(a.segmentIds).toEqual(b.segmentIds);
    expect(a.course.id).toBe(b.course.id);
    expect(courseHash(a.course)).toBe(courseHash(b.course));
  });

  it("assembles start … middles … finish within the pool's segment bounds", () => {
    const t = gen(2);
    const cfg = pool.trackGenerationConfig;
    expect(t.segmentIds.length).toBeGreaterThanOrEqual(cfg.minSegments);
    expect(t.segmentIds.length).toBeLessThanOrEqual(cfg.maxSegments);
    expect(segOf(t.segmentIds[0]!).tags.role).toBe("start");
    expect(segOf(t.segmentIds[t.segmentIds.length - 1]!).tags.role).toBe("finish");
    for (const id of t.segmentIds.slice(1, -1)) expect(segOf(id).tags.role).toBe("middle");
  });

  it("every seam is port-compatible", () => {
    const t = gen(3);
    for (let i = 0; i + 1 < t.placed.length; i++) {
      const out = t.placed[i]!.segment.ports.out[0]!;
      const inp = t.placed[i + 1]!.segment.ports.in[0]!;
      expect(isCompatible(out, inp)).toBe(true);
    }
  });

  it("varies across nonces (not one fixed track)", () => {
    const distinct = new Set(Array.from({ length: 8 }, (_, n) => gen(n).segmentIds.join(",")));
    expect(distinct.size).toBeGreaterThan(1);
  });

  it("derives a 32-byte trackgen seed, domain-separated from the composite", () => {
    const s = deriveTrackgenSeed(seed32(7), CLIENT, 0);
    expect(s).toHaveLength(32);
    // a different nonce yields a different seed.
    expect(Array.from(s)).not.toEqual(Array.from(deriveTrackgenSeed(seed32(7), CLIENT, 1)));
  });
});

describe("compileTrack lays segments end to end", () => {
  const t = generateTrack({ seed: deriveTrackgenSeed(seed32(7), CLIENT, 0), pool, registry });

  it("fans one spawn per ball and puts the finish above the bottom", () => {
    expect(t.course.spawns).toHaveLength(pool.ballCount);
    expect(t.course.finishY).toBeLessThan(t.course.bounds.height);
    expect(t.course.finishY).toBeGreaterThan(0);
    // spawns are ordered left→right and inside the walls.
    for (let i = 1; i < t.course.spawns.length; i++) expect(t.course.spawns[i]!.x).toBeGreaterThan(t.course.spawns[i - 1]!.x);
  });

  it("translates a segment's obstacle to the assembled frame", () => {
    // the pendulum-curtain middle contributes obstacle "pa" (local pivot y=150), pivot shifted by its offset.
    const pend = t.placed.find((p) => p.segment.id === "seg_mid_pendulums");
    if (pend) {
      const obs = t.course.obstacles.find((o) => o.id === "pa")!;
      expect(obs.kind).toBe("pendulum");
      expect(obs.pivot.y).toBe(150 + pend.offsetY); // local 150 + placement offset
    }
  });

  it("translateCollider shifts every vertex by dy", () => {
    const seg = translateCollider({ kind: "segment", a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, restitution: 0.4, friction: 0.05 }, 100);
    expect(seg).toMatchObject({ a: { y: 102 }, b: { y: 104 } });
    const circ = translateCollider({ kind: "circle", center: { x: 5, y: 6 }, radius: 7, restitution: 0.5, friction: 0.02 }, 10);
    expect(circ).toMatchObject({ center: { y: 16 } });
  });

  it("instanceToObstacle lowers a pendulum def + instance to an engine obstacle", () => {
    const def = DEMO_OBSTACLES[0]!; // obs_pendulum_medium
    const obs = instanceToObstacle(
      { id: "p1", ref: def.id, refVersion: def.version, position: { x: 400, y: 200 }, params: { periodMs: 2000, phase: 0 } },
      def, 1000,
    );
    expect(obs).toMatchObject({ id: "p1", kind: "pendulum", stateFn: "pendulum_sine_v1", pivot: { x: 400, y: 1200 } });
    expect(obs.params.periodMs).toBe(2000);
    expect(obs.armLength).toBe(def.physics.armLength);
  });

  it("rejects an empty placement", () => {
    expect(() => compileTrack([] as PlacedSegment[], pool, registry)).toThrow();
  });
});

describe("validators (spec 07)", () => {
  it("a flowing segment passes the solo distribution validator", () => {
    const r = validateSegmentDistribution(segOf("seg_mid_pins"), registry, { simulations: 24 });
    expect(r.completionRate).toBe(1);
    expect(r.outDistribution["out_bottom"]).toBeCloseTo(1, 5);
    expect(r.passed).toBe(true);
  });

  it("a generated track flows: every ball finishes naturally", () => {
    const t = generateTrack({ seed: deriveTrackgenSeed(seed32(7), CLIENT, 0), pool, registry });
    const v = validateTrack(t.course, balls(), {
      runs: 16, serverSeed: seed32(3), clientSeed: CLIENT, maxBiasIndex: 99, // assert FLOW here; bias asserted below
    });
    expect(v.report.flowRate).toBe(1);
    expect(v.flowOk).toBe(true);
    expect(v.report.maxDurationMs).toBeLessThan(45_000); // long ~30s track (msg 2542), well under the 90s cap
  });

  it("the redesigned track is fair: flows and bias within the cap", () => {
    // the 2026-06-08 redesign (pin/teeth fields + dynamic obstacles + bunching + a long
    // track) brought the edge-ride bias from ~3× down under the gate — this asserts the FIX
    // holds. (every-ball-can-win is a CROSS-track property, covered by tools/track-probe.)
    const t = generateTrack({ seed: deriveTrackgenSeed(seed32(7), CLIENT, 2), pool, registry });
    const v = validateTrack(t.course, balls(), { runs: 48, serverSeed: seed32(3), clientSeed: CLIENT });
    expect(v.flowOk).toBe(true);
    expect(v.report.biasIndex).toBeLessThan(2.6);
  });

  it("the bias gate still bites (a tight cap rejects any real distribution)", () => {
    const t = generateTrack({ seed: deriveTrackgenSeed(seed32(7), CLIENT, 2), pool, registry });
    const v = validateTrack(t.course, balls(), { runs: 64, serverSeed: seed32(3), clientSeed: CLIENT, maxBiasIndex: 1.05 });
    expect(v.biasOk).toBe(false);
    expect(v.reasons.some((r) => r.includes("biasIndex"))).toBe(true);
  });
});
