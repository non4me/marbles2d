// Track → CourseDesc compiler. The generator decides WHICH segments go in WHAT
// order; this turns that placement into the flat course the engine actually runs.
// Each segment owns a local +Y-down coordinate space (0..bounds.height); the
// compiler stacks them vertically, translating every collider and obstacle by the
// segment's cumulative Y offset, fans the ball spawns across the start segment's
// in-port band, and drops the finish line just above the assembled bottom.
//
// Obstacle instances (content model) are resolved against the registry and lowered
// to engine obstacles. The MVP engine knows one dynamic obstacle — the pendulum —
// so an instance of any other type is a hard error (caught at generation, not in a
// silent half-built course).

import { canonicalHash } from "../recording/canonical.js";
import type {
  Collider,
  CourseDesc,
  PendulumObstacle,
  Vec2Lit,
} from "../schemas/types.js";
import type { ContentPool, ObstacleDef, ObstacleInstance, TrackSegment } from "../content/types.js";
import type { ContentRegistry } from "../content/validate.js";

/** A segment fixed at a vertical offset in the assembled track (X is always 0; corridors are centre-aligned). */
export interface PlacedSegment {
  segment: TrackSegment;
  offsetY: number;
}

export interface CompileOptions {
  ballRadius?: number;
  gravity?: Vec2Lit;
  spawn?: { xJitter: number; vxJitter: number; vy0: number };
  pacing?: { maxSpeed: number; minDownSpeed: number };
  /** px between the finish line and the assembled bottom edge. */
  finishMargin?: number;
  /** y of the spawn slots (within the start segment, near its top). */
  spawnBandY?: number;
  /** px inset from each end of the spawn band so edge balls clear the walls. */
  spawnInset?: number;
}

const DEFAULTS = {
  ballRadius: 18, // bigger marbles: design (pattern/number) is visible in-race + more collision drama
  gravity: { x: 0, y: 820 } as Vec2Lit, // slightly slower fall (msg 2541) — duration mostly from a LONGER track (2542)
  spawn: { xJitter: 18, vxJitter: 44, vy0: 64 },
  pacing: { maxSpeed: 1120, minDownSpeed: 135 }, // a touch lower terminal cap = calmer, more trackable
  finishMargin: 80,
  spawnBandY: 60,
  spawnInset: 30,
};

/** Shift a collider down by `dy` (returns a fresh object; inputs are immutable content). */
export function translateCollider(c: Collider, dy: number): Collider {
  switch (c.kind) {
    case "segment":
      return { ...c, a: { x: c.a.x, y: c.a.y + dy }, b: { x: c.b.x, y: c.b.y + dy } };
    case "arc":
      return { ...c, center: { x: c.center.x, y: c.center.y + dy } };
    case "circle":
      return { ...c, center: { x: c.center.x, y: c.center.y + dy } };
  }
}

/** All of a segment's static colliders, translated to the assembled frame. */
export function segmentColliders(segment: TrackSegment, dy: number): Collider[] {
  return segment.geometry.staticColliders.map((c) => translateCollider(c, dy));
}

/** Lower one content obstacle instance to an engine obstacle (pendulum only in MVP). */
export function instanceToObstacle(inst: ObstacleInstance, def: ObstacleDef, dy: number): PendulumObstacle {
  if (def.type !== "pendulum" || !def.stateFn) {
    throw new Error(`trackgen: obstacle "${def.id}" of type "${def.type}" has no engine lowering yet (MVP supports pendulum only)`);
  }
  const num = (key: string, fallback: number): number => {
    const v = inst.params[key];
    if (typeof v === "number") return v;
    return def.parametersSchema[key]?.default ?? fallback;
  };
  return {
    id: inst.id,
    kind: "pendulum",
    stateFn: def.stateFn,
    pivot: { x: inst.position.x, y: inst.position.y + dy },
    armLength: def.physics.armLength ?? 150,
    bobRadius: def.physics.bobRadius ?? 25,
    restitution: def.physics.restitution ?? 0.8,
    params: {
      periodMs: num("periodMs", 1800),
      phase: num("phase", 0),
      amplitudeRad: def.physics.amplitudeRad ?? 1.0,
    },
  };
}

/** All of a segment's obstacles, resolved + translated. Throws on a dangling ref. */
export function segmentObstacles(segment: TrackSegment, registry: ContentRegistry, dy: number): PendulumObstacle[] {
  return segment.obstacles.map((inst) => {
    const def = registry.obstacle(inst.ref);
    if (!def) throw new Error(`trackgen: segment "${segment.id}" references unknown obstacle "${inst.ref}"`);
    return instanceToObstacle(inst, def, dy);
  });
}

/** Evenly fan `n` spawn slots across [bandLeft, bandRight] at height `y`. */
function fanSpawns(n: number, centerX: number, bandWidth: number, inset: number, y: number): Vec2Lit[] {
  const half = Math.max(0, bandWidth / 2 - inset);
  const left = centerX - half;
  const right = centerX + half;
  if (n <= 1) return [{ x: centerX, y }];
  const out: Vec2Lit[] = new Array<Vec2Lit>(n);
  for (let i = 0; i < n; i++) out[i] = { x: left + ((right - left) * i) / (n - 1), y };
  return out;
}

/** Compile a placement into a runnable course. The geometry hash distinguishes tracks that share a pool id. */
export function compileTrack(
  placed: PlacedSegment[],
  pool: ContentPool,
  registry: ContentRegistry,
  opts: CompileOptions = {},
): CourseDesc {
  if (placed.length === 0) throw new Error("trackgen: empty placement");
  const o = { ...DEFAULTS, ...opts };

  const colliders: Collider[] = [];
  const obstacles: PendulumObstacle[] = [];
  let width = 0;
  let bottom = 0;
  for (const p of placed) {
    colliders.push(...segmentColliders(p.segment, p.offsetY));
    obstacles.push(...segmentObstacles(p.segment, registry, p.offsetY));
    width = Math.max(width, p.segment.bounds.width);
    bottom = Math.max(bottom, p.offsetY + p.segment.bounds.height);
  }

  // Spawns fan across the start segment's first in-port (its declared spawn band).
  const start = placed[0]!.segment;
  const band = start.ports.in[0];
  const spawns = fanSpawns(pool.ballCount, band?.position.x ?? width / 2, band?.width ?? width, o.spawnInset, o.spawnBandY);

  // Deterministic id suffix so two different tracks of the same pool don't collide.
  const placementHash = canonicalHash({
    pool: pool.id,
    segs: placed.map((p) => ({ id: p.segment.id, version: p.segment.version, y: p.offsetY })),
  });

  return {
    id: `gen:${pool.id}:${placementHash.slice(0, 12)}`,
    version: 1,
    bounds: { width, height: bottom },
    gravity: o.gravity,
    ballRadius: o.ballRadius,
    spawns,
    spawn: o.spawn,
    finishY: bottom - o.finishMargin,
    pacing: o.pacing,
    colliders,
    obstacles,
  };
}
