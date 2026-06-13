// The content catalog the backend serves from: the union of the demo content and
// the generated-pool segment library (both are fixtures until the admin authors
// real content, D2). Used to build the registry the round pipeline runs on AND to
// back the admin's read-only content modules (segments/balls/obstacles/pools).

import {
  DEMO_SEGMENTS, DEMO_BALL_DEFS, DEMO_OBSTACLES, DEMO_POOL,
  GENERATED_SEGMENTS, GENERATED_POOL,
  type BallDef, type ContentPool, type ContentRegistry, type ObstacleDef, type TrackSegment,
} from "@marbles-race/core";

export const ALL_SEGMENTS: ReadonlyArray<Readonly<TrackSegment>> = [...DEMO_SEGMENTS, ...GENERATED_SEGMENTS];
export const ALL_BALLS: ReadonlyArray<Readonly<BallDef>> = DEMO_BALL_DEFS;
export const ALL_OBSTACLES: ReadonlyArray<Readonly<ObstacleDef>> = DEMO_OBSTACLES;
export const ALL_POOLS: ContentPool[] = [DEMO_POOL, GENERATED_POOL];

/** Registry resolving every catalog artifact by id (demo + generated). */
export function buildFullRegistry(): ContentRegistry {
  const seg = new Map(ALL_SEGMENTS.map((s) => [s.id, s]));
  const ball = new Map(ALL_BALLS.map((b) => [b.id, b]));
  const obs = new Map(ALL_OBSTACLES.map((o) => [o.id, o]));
  return {
    segment: (id) => seg.get(id),
    ball: (id) => ball.get(id),
    obstacle: (id) => obs.get(id),
  };
}
