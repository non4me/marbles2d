// 2D collision resolution: circle vs segment / arc / circle, and ball vs ball.
// Each function mutates the body(ies) IN PLACE (position correction + impulse)
// and returns whether a penetration occurred this call (used for rising-edge
// event detection). Pure scalar math, only +,-,*,/ and sqrt (portable), so every
// result is bitwise-identical across engines. Mirrors the spec pseudocode (05).

import { sqrt, atan2 } from "../math/ops.js";
import type { ArcCollider, SegmentCollider } from "../schemas/types.js";

const TWO_PI = 2 * Math.PI;

/** Mutable physical body (a ball, or one side of a ball-ball pair). */
export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

// Positive modulo into [0, m).
const pmod = (a: number, m: number): number => ((a % m) + m) % m;

/**
 * Resolve ball (radius r) against a line segment. Returns true if it was
 * penetrating. Position is corrected out along the contact normal; an impulse
 * with restitution is applied only when the ball is moving INTO the surface;
 * Coulomb-style tangential friction damps sliding.
 */
export function collideSegment(ball: Body, seg: SegmentCollider, r: number): boolean {
  const ax = seg.a.x, ay = seg.a.y, bx = seg.b.x, by = seg.b.y;
  const abx = bx - ax, aby = by - ay;
  const abLen2 = abx * abx + aby * aby || 1e-12;
  let t = ((ball.x - ax) * abx + (ball.y - ay) * aby) / abLen2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + abx * t, cy = ay + aby * t;
  const dx = ball.x - cx, dy = ball.y - cy;
  const d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return false;

  const d = sqrt(d2);
  let nx: number, ny: number;
  if (d > 1e-9) {
    nx = dx / d;
    ny = dy / d;
  } else {
    // Ball centre exactly on the segment line: use the segment's perpendicular.
    const inv = 1 / sqrt(abLen2);
    nx = -aby * inv;
    ny = abx * inv;
  }
  const penetration = r - d;
  ball.x += nx * penetration;
  ball.y += ny * penetration;

  const vn = ball.vx * nx + ball.vy * ny;
  if (vn < 0) {
    const j = -(1 + seg.restitution) * vn;
    ball.vx += nx * j;
    ball.vy += ny * j;
    // Tangent friction (tangent = perp(normal)).
    const tx = -ny, ty = nx;
    const vt = ball.vx * tx + ball.vy * ty;
    const fj = -seg.friction * vt;
    ball.vx += tx * fj;
    ball.vy += ty * fj;
  }
  return true;
}

/**
 * Resolve ball against a thin curved wall (an arc of a circle). The arc is only
 * solid within its angular span; outside the span the ball passes the gap.
 */
export function collideArc(ball: Body, arc: ArcCollider, r: number): boolean {
  const dx = ball.x - arc.center.x, dy = ball.y - arc.center.y;
  const d = sqrt(dx * dx + dy * dy);
  if (d < 1e-9) return false;
  // Radial distance from the arc surface.
  const radial = d - arc.radius;
  if (radial < 0 ? -radial >= r : radial >= r) return false;
  // Inside the angular span? (handles wraparound)
  const ang = atan2(dy, dx);
  const span = pmod(arc.endAngle - arc.startAngle, TWO_PI) || TWO_PI;
  const rel = pmod(ang - arc.startAngle, TWO_PI);
  if (rel > span) return false;

  // Normal points radially toward the ball side of the surface.
  const sign = radial >= 0 ? 1 : -1;
  const nx = (dx / d) * sign, ny = (dy / d) * sign;
  const penetration = r - (radial >= 0 ? radial : -radial);
  ball.x += nx * penetration;
  ball.y += ny * penetration;

  const vn = ball.vx * nx + ball.vy * ny;
  if (vn < 0) {
    const j = -(1 + arc.restitution) * vn;
    ball.vx += nx * j;
    ball.vy += ny * j;
    const tx = -ny, ty = nx;
    const vt = ball.vx * tx + ball.vy * ty;
    const fj = -arc.friction * vt;
    ball.vx += tx * fj;
    ball.vy += ty * fj;
  }
  return true;
}

/**
 * Resolve ball against a fixed (kinematic) circle of radius `cr` at (cx,cy) —
 * used for circle colliders and the pendulum bob (treated as static at its
 * current position this tick; it imparts no momentum, only deflects).
 */
export function collideCircleStatic(
  ball: Body,
  cx: number,
  cy: number,
  cr: number,
  restitution: number,
  r: number,
): boolean {
  const dx = ball.x - cx, dy = ball.y - cy;
  const d2 = dx * dx + dy * dy;
  const min = r + cr;
  if (d2 >= min * min) return false;
  const d = sqrt(d2);
  let nx: number, ny: number;
  if (d > 1e-9) {
    nx = dx / d;
    ny = dy / d;
  } else {
    nx = 0;
    ny = -1;
  }
  const penetration = min - d;
  ball.x += nx * penetration;
  ball.y += ny * penetration;
  const vn = ball.vx * nx + ball.vy * ny;
  if (vn < 0) {
    const j = -(1 + restitution) * vn;
    ball.vx += nx * j;
    ball.vy += ny * j;
  }
  return true;
}

/**
 * Resolve a pair of equal-mass balls (radius r). Splits position correction and
 * impulse equally. Mirrors the spec's collideBallVsBall (05).
 */
export function collideBallBall(a: Body, b: Body, r: number, restitution: number): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  const min = r + r;
  if (d2 >= min * min) return false;
  const d = sqrt(d2);
  let nx: number, ny: number;
  if (d > 1e-9) {
    nx = dx / d;
    ny = dy / d;
  } else {
    nx = 0;
    ny = 1;
  }
  const penetration = min - d;
  const half = penetration * 0.5;
  a.x -= nx * half;
  a.y -= ny * half;
  b.x += nx * half;
  b.y += ny * half;

  const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
  const vn = rvx * nx + rvy * ny;
  if (vn < 0) {
    const j = (-(1 + restitution) * vn) * 0.5;
    a.vx -= nx * j;
    a.vy -= ny * j;
    b.vx += nx * j;
    b.vy += ny * j;
  }
  return true;
}
