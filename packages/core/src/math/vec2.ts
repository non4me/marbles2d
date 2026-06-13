// 2D vector helpers used by geometry/colliders. Only portable IEEE ops
// (+,-,*,/,sqrt) so every result is bitwise-identical across engines. The
// physics hot loop keeps ball state in flat scalar fields for speed; these
// immutable helpers are for collider geometry and collision-result math, where
// clarity beats the allocation cost (the sim runs offline, not per-anim-frame).

import { sqrt } from "./ops.js";

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export const vec2 = (x: number, y: number): Vec2 => ({ x, y });

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });

/** a + b*s — fused add-scaled (still just +,*; not an FMA). */
export const addScaled = (a: Vec2, b: Vec2, s: number): Vec2 => ({ x: a.x + b.x * s, y: a.y + b.y * s });

export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;

/** Right-hand perpendicular (rotate +90°): (x,y) -> (-y, x). */
export const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });

export const lenSq = (a: Vec2): number => a.x * a.x + a.y * a.y;

export const len = (a: Vec2): number => sqrt(a.x * a.x + a.y * a.y);

export const dist = (a: Vec2, b: Vec2): number => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return sqrt(dx * dx + dy * dy);
};

/**
 * Unit vector. Returns the given fallback (default +Y) when the input is
 * zero-length, so callers get a defined, deterministic direction instead of NaN.
 */
export const normalize = (a: Vec2, fallback: Vec2 = { x: 0, y: 1 }): Vec2 => {
  const l = len(a);
  if (l === 0) return fallback;
  const inv = 1 / l;
  return { x: a.x * inv, y: a.y * inv };
};
