// Course provider for the round pipeline. A pool whose segment library has start +
// finish segments is PROCEDURALLY GENERATED per round (trackgen, spec 07): the track
// seed is derived from the round's provably-fair inputs, so the verifier can
// reproduce the exact course from the public seed + revealed server seed. Any other
// pool (e.g. the fixed demo) falls back to the hand-authored demo course.
//
// Wired into RoundService.courseFor; the registry comes from the content store.

import {
  buildDemoCourse,
  deriveTrackgenSeed,
  generateTrack,
  type ContentPool,
  type ContentRegistry,
  type CourseDesc,
} from "@marbles-race/core";
import type { CourseContext } from "./roundService.js";

/** True when the pool's segments include both a start and a finish (trackgen-capable). */
export function isGeneratable(pool: ContentPool, registry: ContentRegistry): boolean {
  let hasStart = false;
  let hasFinish = false;
  for (const ref of pool.segments) {
    const role = registry.segment(ref.id)?.tags.role;
    if (role === "start") hasStart = true;
    else if (role === "finish") hasFinish = true;
  }
  return hasStart && hasFinish;
}

/** Build a RoundService course provider that generates tracks for generatable pools. */
export function makeCourseProvider(registry: ContentRegistry): (pool: ContentPool, ctx: CourseContext) => CourseDesc {
  return (pool, ctx) => {
    if (!isGeneratable(pool, registry)) return buildDemoCourse();
    const seed = deriveTrackgenSeed(ctx.serverSeed, ctx.clientSeed, ctx.nonce);
    return generateTrack({ seed, pool, registry }).course;
  };
}
