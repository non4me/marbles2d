// Unit invariants for the collision primitives. The simulator leans on these
// every substep, so pin the contract directly: penetration is resolved (the ball
// ends OUTSIDE the surface), restitution reflects only inbound motion, a clean
// miss is a no-op, and ball↔ball is symmetric + momentum-conserving (the equal-
// mass split a provably-fair race depends on).

import { describe, it, expect } from "vitest";
import {
  collideSegment,
  collideArc,
  collideCircleStatic,
  collideBallBall,
  type Body,
} from "./collide.js";
import type { SegmentCollider, ArcCollider } from "../schemas/types.js";

const ball = (x: number, y: number, vx = 0, vy = 0): Body => ({ x, y, vx, vy });

describe("collideSegment", () => {
  const floor: SegmentCollider = {
    kind: "segment", a: { x: 0, y: 100 }, b: { x: 200, y: 100 }, restitution: 0.5, friction: 0,
  };

  it("pushes a penetrating ball back out and reflects its inbound velocity", () => {
    const b = ball(100, 95, 0, 50); // centre 5px below the line top, falling
    expect(collideSegment(b, floor, 10)).toBe(true);
    expect(b.y).toBeCloseTo(90, 9); // resting exactly r above the line
    expect(b.vy).toBeCloseTo(-25, 9); // 50 → -25 under restitution 0.5
  });

  it("is a no-op for a ball that isn't touching", () => {
    const b = ball(100, 50, 3, 7);
    expect(collideSegment(b, floor, 10)).toBe(false);
    expect(b).toEqual(ball(100, 50, 3, 7));
  });

  it("does not add energy when the ball is moving away from the surface", () => {
    const b = ball(100, 95, 0, -40); // overlapping but already moving up
    collideSegment(b, floor, 10);
    expect(b.vy).toBe(-40); // position corrected, but no bounce impulse
  });
});

describe("collideCircleStatic", () => {
  it("ejects a ball overlapping the circle to the contact surface", () => {
    const b = ball(100, 100); // 20px from centre below; surface at r+cr=25
    expect(collideCircleStatic(b, 100, 120, 15, 0.6, 10)).toBe(true);
    expect(b.y).toBeCloseTo(95, 9); // pushed 5px up along the normal
  });

  it("ignores a circle the ball doesn't reach", () => {
    const b = ball(100, 100, 1, 1);
    expect(collideCircleStatic(b, 100, 200, 15, 0.6, 10)).toBe(false);
    expect(b).toEqual(ball(100, 100, 1, 1));
  });
});

describe("collideArc", () => {
  const arc: ArcCollider = {
    kind: "arc", center: { x: 100, y: 100 }, radius: 50,
    startAngle: 0, endAngle: Math.PI, restitution: 0.5, friction: 0,
  };

  it("collides with a ball inside the angular span", () => {
    expect(collideArc(ball(142, 100), arc, 10)).toBe(true); // angle 0 ∈ [0,π]
  });

  it("passes a ball outside the angular span (the gap)", () => {
    expect(collideArc(ball(100, 58), arc, 10)).toBe(false); // angle -π/2 ∉ [0,π]
  });
});

describe("collideBallBall", () => {
  it("separates an overlapping pair symmetrically and conserves momentum", () => {
    const a = ball(100, 100, 10, 0);
    const b = ball(110, 100, 0, 0); // overlap by 10 (sum radii 20)
    expect(collideBallBall(a, b, 10, 0.5)).toBe(true);
    // Equal & opposite position correction.
    expect(a.x).toBeCloseTo(95, 9);
    expect(b.x).toBeCloseTo(115, 9);
    // 1-D momentum preserved (equal mass).
    expect(a.vx + b.vx).toBeCloseTo(10, 9);
    // Approaching velocity flips sign side-to-side.
    expect(b.vx).toBeGreaterThan(a.vx);
  });

  it("is order-symmetric: the physical outcome is independent of argument order", () => {
    // Physical pair: L at x=100 moving right, R at x=110 still.
    const L1 = ball(100, 100, 10, 0), R1 = ball(110, 100, 0, 0);
    collideBallBall(L1, R1, 10, 0.5); // natural order (L first)
    const L2 = ball(100, 100, 10, 0), R2 = ball(110, 100, 0, 0);
    collideBallBall(R2, L2, 10, 0.5); // swapped order (R first)
    // Each ball must end identically regardless of which arg slot it occupied —
    // this is what lets the simulator resolve pairs order-independently.
    expect(L2.x).toBeCloseTo(L1.x, 9);
    expect(R2.x).toBeCloseTo(R1.x, 9);
    expect(L2.vx).toBeCloseTo(L1.vx, 9);
    expect(R2.vx).toBeCloseTo(R1.vx, 9);
  });

  it("leaves a non-overlapping pair untouched", () => {
    const a = ball(100, 100, 5, 0), b = ball(200, 100, 0, 0);
    expect(collideBallBall(a, b, 10, 0.5)).toBe(false);
    expect(a.x).toBe(100);
    expect(b.x).toBe(200);
  });
});
