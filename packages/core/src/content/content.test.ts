// Content model: lifecycle invariants (immutable-after-publish, versioning) and
// the static validators (structural + ADR-004 + referential). The demo fixtures
// must pass clean; deliberately-broken variants must be caught with a useful path.

import { describe, it, expect } from "vitest";
import {
  publish,
  revise,
  transition,
  validateSegment,
  validateObstacleDef,
  validateBallDef,
  validateContentPool,
  validateInstanceParams,
  validatePoolReferences,
  DEMO_OBSTACLES,
  DEMO_BALL_DEFS,
  DEMO_SEGMENTS,
  DEMO_POOL,
  buildDemoRegistry,
  type BallDef,
  type ObstacleDef,
  type TrackSegment,
} from "../index.js";

const T = "2026-06-07T00:00:00Z";
const seg = (): TrackSegment => structuredClone(DEMO_SEGMENTS[0]!) as TrackSegment;
const ball = (): BallDef => structuredClone(DEMO_BALL_DEFS[1]!) as BallDef;
const obs = (): ObstacleDef => structuredClone(DEMO_OBSTACLES[0]!) as ObstacleDef;

describe("lifecycle: immutable-after-publish + versioning", () => {
  it("publish stamps status/publishedAt + a content hash and freezes the artifact", () => {
    const draft = { ...obs(), status: "draft" as const, version: 2 };
    const pub = publish(draft, T);
    expect(pub.artifact.status).toBe("published");
    expect(pub.artifact.publishedAt).toBe(T);
    expect(pub.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(Object.isFrozen(pub.artifact)).toBe(true);
    expect(() => { (pub.artifact as { name: string }).name = "mutated"; }).toThrow();
  });

  it("a content hash is stable for identical bytes", () => {
    const a = publish({ ...obs(), status: "draft" as const }, T);
    const b = publish({ ...obs(), status: "draft" as const }, T);
    expect(b.contentHash).toBe(a.contentHash);
  });

  it("refuses to publish anything that is not a draft", () => {
    expect(() => publish({ ...obs(), status: "published" as const }, T)).toThrow(/only a draft/);
  });

  it("revise makes a NEW draft version, leaving the published one intact", () => {
    const pub = publish({ ...obs(), status: "draft" as const, version: 2 }, T);
    const next = revise(pub.artifact, { name: "Heavier pendulum" }, T);
    expect(next.version).toBe(3);
    expect(next.status).toBe("draft");
    expect(next.id).toBe(pub.artifact.id);
    expect(next.publishedAt).toBeUndefined();
    expect(pub.artifact.version).toBe(2); // original untouched
  });

  it("transition moves published → deprecated, but not a draft", () => {
    const pub = publish({ ...obs(), status: "draft" as const }, T);
    expect(transition(pub.artifact, "deprecated", T).status).toBe("deprecated");
    expect(() => transition({ ...obs(), status: "draft" as const }, "archived", T)).toThrow(/publish it before/);
  });
});

describe("validators: the demo content is clean", () => {
  it("every demo artifact passes structural validation", () => {
    expect(validateSegment(DEMO_SEGMENTS[0]!).ok).toBe(true);
    expect(validateObstacleDef(DEMO_OBSTACLES[0]!).ok).toBe(true);
    for (const b of DEMO_BALL_DEFS) expect(validateBallDef(b).ok).toBe(true);
    expect(validateContentPool(DEMO_POOL).ok).toBe(true);
  });

  it("the demo pool's references all resolve (published, version-sufficient, validated)", () => {
    const res = validatePoolReferences(DEMO_POOL, buildDemoRegistry());
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
  });
});

describe("validators: catch broken content", () => {
  it("flags out-port weights that don't sum to ~1", () => {
    const s = seg();
    s.ports.out[0]!.weight = 0.9; // 0.9 + 0.5 ≠ 1
    const res = validateSegment(s);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.path.includes("weight"))).toBe(true);
  });

  it("flags a port with non-positive width and a bad velocity envelope", () => {
    const s = seg();
    s.ports.in[0]!.width = 0;
    s.ports.in[0]!.velocityEnvelope = { min: 600, max: 100 };
    const res = validateSegment(s);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.path.endsWith(".width"))).toBe(true);
    expect(res.errors.some((e) => e.path.endsWith(".velocityEnvelope"))).toBe(true);
  });

  it("enforces ADR-004: a ball with a physicsOverride is rejected", () => {
    const b = ball();
    (b as { physicsOverride: unknown }).physicsOverride = { mass: 2 };
    const res = validateBallDef(b);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.path === "physicsOverride")).toBe(true);
  });

  it("rejects an obstacle def whose param default is out of [min,max]", () => {
    const o = obs();
    o.parametersSchema.periodMs = { type: "number", min: 800, max: 4000, default: 5000 };
    expect(validateObstacleDef(o).ok).toBe(false);
  });

  it("requires a stateFn on a dynamic obstacle", () => {
    const o = obs();
    delete (o as { stateFn?: unknown }).stateFn;
    const res = validateObstacleDef(o);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.path === "stateFn")).toBe(true);
  });

  it("validates instance params against the def's schema bounds", () => {
    const o = obs();
    const inst = seg().obstacles[0]!;
    expect(validateInstanceParams(inst, o).ok).toBe(true);
    const bad = { ...inst, params: { periodMs: 10_000 } }; // > max 4000
    expect(validateInstanceParams(bad, o).ok).toBe(false);
  });
});

describe("validators: referential integrity failures", () => {
  it("fails a pool that references an unknown segment", () => {
    const pool = { ...DEMO_POOL, segments: [{ id: "seg_does_not_exist", minVersion: 1 }] };
    const res = validatePoolReferences(pool, buildDemoRegistry());
    expect(res.ok).toBe(false);
    expect(res.errors[0]!.message).toMatch(/unknown segment/);
  });

  it("fails when a required minVersion exceeds what's published", () => {
    const pool = { ...DEMO_POOL, segments: [{ id: "seg_zigzag_chaos_002", minVersion: 99 }] };
    expect(validatePoolReferences(pool, buildDemoRegistry()).ok).toBe(false);
  });

  it("fails when an allow-list excludes an obstacle a segment uses", () => {
    const pool = { ...DEMO_POOL, obstaclesAllowList: ["obs_something_else"] };
    const res = validatePoolReferences(pool, buildDemoRegistry());
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.message.includes("allow-list"))).toBe(true);
  });
});
