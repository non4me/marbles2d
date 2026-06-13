// Candidate scoring + weighted selection (spec 07 §"Scoring candidates"). Once
// the set of physically-compatible next segments is known, the generator weights
// them so the assembled track is varied (no immediate repeats, fresh themes) and
// its average chaos drifts toward the pool's target — then draws one with
// probability ∝ score. Every random draw comes from the round's single seeded
// PRNG in a fixed order, so the result is deterministic. The two transcendentals
// (exp for the chaos falloff, pow for recency damping) route through math/ops.
//
// This is generation, not the bitwise kernel: the produced course is captured in
// the Recording and the verifier re-runs THAT, so cross-arch bit-identicality of
// the scorer is not a consensus requirement — only same-machine determinism is,
// which exp/pow satisfy.

import { exp, pow } from "../math/ops.js";
import type { Xoshiro256ss } from "../rng/xoshiro256.js";
import type { SegmentPort, TrackSegment } from "../content/types.js";

export interface ScoringConfig {
  /** How many recent segments the recency/theme checks look back over. */
  lookbackN: number;
  /** Score ×= this ^ (times the segment appears in the lookback window). */
  recencyDampening: number;
  /** Score ×= exp(−|newAvgChaos − target| × strength). */
  chaosBalanceStrength: number;
  /** Score ×= 1 + (count of themes not seen recently) × bonus. */
  themeDiversityBonus: number;
  /** Score ×= (1−jitter) + U[0,1)×2·jitter, i.e. a ±jitter random wobble. */
  jitter: number;
}

export const DEFAULT_SCORING: ScoringConfig = {
  lookbackN: 3,
  recencyDampening: 0.4,
  chaosBalanceStrength: 0.5,
  themeDiversityBonus: 0.25,
  jitter: 0.2,
};

/** A candidate downstream attachment: a segment + the in-port it would join through. */
export interface Candidate {
  seg: TrackSegment;
  inPort: SegmentPort;
}

export interface Scored extends Candidate {
  score: number;
}

/** What the scorer reads about the track built so far. */
export interface AssemblyView {
  /** ids of the last `lookbackN` placed segments (order irrelevant; we count). */
  recentIds: string[];
  /** themes present in the last `lookbackN` placed segments. */
  recentThemes: Set<string>;
  /** sum of chaosLevel over all placed segments. */
  chaosSum: number;
  /** number of segments placed so far. */
  segmentCount: number;
}

/** Spec 07 scoreCandidate: higher → likelier to be chosen by `pickWeighted`. */
export function scoreCandidate(
  c: Candidate,
  view: AssemblyView,
  targetChaos: number,
  rng: Xoshiro256ss,
  cfg: ScoringConfig = DEFAULT_SCORING,
): number {
  let score = 1.0;

  // 1. Recency penalty — discourage repeating a just-used segment.
  const usedCount = view.recentIds.filter((id) => id === c.seg.id).length;
  score *= pow(cfg.recencyDampening, usedCount);

  // 2. Chaos balance — pull the running mean chaos toward the pool target.
  const newAvg = (view.chaosSum + c.seg.tags.chaosLevel) / (view.segmentCount + 1);
  score *= exp(-Math.abs(newAvg - targetChaos) * cfg.chaosBalanceStrength);

  // 3. Theme diversity — reward themes not seen in the recent window.
  const newThemes = c.seg.tags.themes.filter((t) => !view.recentThemes.has(t)).length;
  score *= 1 + newThemes * cfg.themeDiversityBonus;

  // 4. ±jitter so identical pool states still vary round to round.
  score *= 1 - cfg.jitter + rng.nextFloat01() * (2 * cfg.jitter);

  return score;
}

/** Draw one candidate with probability proportional to its score. */
export function pickWeighted<T extends { score: number }>(rng: Xoshiro256ss, scored: T[]): T {
  if (scored.length === 0) throw new Error("pickWeighted: no candidates");
  let total = 0;
  for (const s of scored) total += Math.max(0, s.score);
  // Degenerate (all scores ≤ 0): fall back to a uniform pick (still one draw).
  if (total <= 0) return scored[rng.nextInt(0, scored.length)]!;
  let r = rng.nextFloat01() * total;
  for (const s of scored) {
    r -= Math.max(0, s.score);
    if (r < 0) return s;
  }
  return scored[scored.length - 1]!; // floating-point tail guard
}

/** Uniform pick over a non-empty list (start/finish selection). Consumes one draw. */
export function pickRandom<T>(rng: Xoshiro256ss, xs: readonly T[]): T {
  if (xs.length === 0) throw new Error("pickRandom: empty list");
  return xs[rng.nextInt(0, xs.length)]!;
}
