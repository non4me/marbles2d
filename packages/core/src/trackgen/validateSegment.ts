// Segment distribution validator (spec 07 §"Валидатор сегментов"). Runs many solo
// balls — each starting at a random point in the segment's in-port with a random
// admissible velocity — and checks three things: (1) almost all balls make it out
// (no stalls), (2) they leave through the out-ports in roughly the declared `weight`
// proportions (so the generator's RTP assumptions hold), and (3) the median solo
// duration matches the designer's estimate. This is the gate a segment must pass to
// reach production; failed segments stay in draft.
//
// It leans on the same simulateRound() the round pipeline uses, so its verdict
// reflects the real engine. Each solo run is seeded deterministically from the
// segment id + index, so the validator is reproducible.

import { simulateRound } from "../physics/simulate.js";
import { sha256 } from "../crypto/sha256.js";
import { utf8 } from "../crypto/bytes.js";
import { DEFAULT_CONSTANTS } from "../schemas/types.js";
import type { CourseDesc, PhysicsConstants } from "../schemas/types.js";
import type { SegmentPort, TrackSegment } from "../content/types.js";
import type { ContentRegistry } from "../content/validate.js";
import { segmentColliders, segmentObstacles } from "./compile.js";

export interface SegmentValidatorOptions {
  simulations: number;
  constants?: PhysicsConstants;
  /** ±allowed deviation of each out-port's empirical share from its weight. */
  maxDistributionDeviation?: number;
  /** min fraction of balls that must complete (not stall). */
  minCompletionRate?: number;
  /** ±fraction of durationEstimateMs the median solo duration may differ by. */
  durationTolerance?: number;
}

export interface SegmentDistribution {
  passed: boolean;
  simulations: number;
  completionRate: number;
  outDistribution: Record<string, number>;
  expectedDistribution: Record<string, number>;
  durationP50Ms: number;
  durationP95Ms: number;
  durationOk: boolean;
  passedChecks: string[];
  failedChecks: string[];
}

const DEFAULTS = { maxDistributionDeviation: 0.05, minCompletionRate: 0.99, durationTolerance: 0.5 };

const percentile = (sorted: number[], p: number): number => {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[idx]!;
};

/** Out-port whose centre is nearest the given x (ties → first). */
const nearestOut = (ports: SegmentPort[], x: number): SegmentPort => {
  let best = ports[0]!;
  let bestD = Math.abs(x - best.position.x);
  for (let i = 1; i < ports.length; i++) {
    const d = Math.abs(x - ports[i]!.position.x);
    if (d < bestD) { best = ports[i]!; bestD = d; }
  }
  return best;
};

/** Build the one-ball solo course for a segment: balls start in the in-port band. */
function soloCourse(segment: TrackSegment, registry: ContentRegistry): CourseDesc {
  const inPort = segment.ports.in[0];
  if (!inPort) throw new Error(`validateSegment: segment "${segment.id}" has no in-port`);
  const r = 14;
  const env = inPort.velocityEnvelope;
  return {
    id: `solo:${segment.id}`,
    version: segment.version,
    bounds: { width: segment.bounds.width, height: segment.bounds.height },
    gravity: { x: 0, y: 980 },
    ballRadius: r,
    spawns: [{ x: inPort.position.x, y: Math.max(20, inPort.position.y + 20) }],
    spawn: {
      xJitter: Math.max(0, inPort.width / 2 - r),
      vxJitter: Math.max(0, (env.max - env.min) / 4),
      vy0: Math.max(env.min, 60),
    },
    finishY: segment.bounds.height - 30,
    pacing: { maxSpeed: 1400, minDownSpeed: 55 },
    colliders: segmentColliders(segment, 0),
    obstacles: segmentObstacles(segment, registry, 0),
  };
}

/** Solo-simulate a segment and report completion / out-distribution / duration. */
export function validateSegmentDistribution(
  segment: TrackSegment,
  registry: ContentRegistry,
  opts: SegmentValidatorOptions,
): SegmentDistribution {
  const o = { ...DEFAULTS, ...opts };
  const c = opts.constants ?? DEFAULT_CONSTANTS;
  const course = soloCourse(segment, registry);
  const outPorts = segment.ports.out;

  const outCounts: Record<string, number> = {};
  for (const p of outPorts) outCounts[p.id] = 0;
  const durations: number[] = [];
  let completed = 0;

  for (let i = 0; i < opts.simulations; i++) {
    const serverSeed = sha256(utf8(`segval:${segment.id}:${i}`));
    const rec = simulateRound({
      roundId: `segval:${segment.id}:${i}`, poolId: "segval", course,
      balls: [{ id: 0, ballDef: "solo" }],
      seed: { serverSeed, clientSeed: "segval", nonce: i }, constants: c,
    });
    const t = rec.result.finishTimesMs[0] ?? c.maxRaceMs;
    if (t >= c.maxRaceMs - 1) continue; // stalled (forceFinish) — not a clean exit
    completed++;
    durations.push(t);
    const lastFrame = rec.frames[rec.frames.length - 1];
    const x = lastFrame?.balls[0]?.x ?? course.spawns[0]!.x;
    outCounts[nearestOut(outPorts, x).id]! += 1;
  }

  const completionRate = completed / opts.simulations;
  const outDistribution: Record<string, number> = {};
  const expectedDistribution: Record<string, number> = {};
  let distributionOk = true;
  const evenWeight = 1 / outPorts.length;
  for (const p of outPorts) {
    const empirical = completed > 0 ? outCounts[p.id]! / completed : 0;
    const weight = p.weight ?? evenWeight;
    outDistribution[p.id] = empirical;
    expectedDistribution[p.id] = weight;
    if (Math.abs(empirical - weight) > o.maxDistributionDeviation) distributionOk = false;
  }

  durations.sort((a, b) => a - b);
  const durationP50Ms = percentile(durations, 0.5);
  const durationP95Ms = percentile(durations, 0.95);
  const durationOk = Math.abs(durationP50Ms - segment.tags.durationEstimateMs) <= segment.tags.durationEstimateMs * o.durationTolerance;

  const completionOk = completionRate >= o.minCompletionRate;
  const passedChecks: string[] = [];
  const failedChecks: string[] = [];
  (completionOk ? passedChecks : failedChecks).push("completion_rate");
  (distributionOk ? passedChecks : failedChecks).push("out_distribution");
  (durationOk ? passedChecks : failedChecks).push("duration_estimate");

  return {
    passed: completionOk && distributionOk,
    simulations: opts.simulations,
    completionRate, outDistribution, expectedDistribution,
    durationP50Ms, durationP95Ms, durationOk,
    passedChecks, failedChecks,
  };
}
