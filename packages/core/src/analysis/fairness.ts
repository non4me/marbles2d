// Fairness / EV-bias probe (plan M4, risk R16 + the per-lane/spawn-clip bias
// guard). A course can be perfectly DETERMINISTIC yet deeply UNFAIR: if its
// geometry funnels a particular spawn slot to the front, "bet that slot" becomes
// a winning strategy and the provably-fair story is hollow. This module quantifies
// that by running a course over many seeds and reporting the win distribution,
// how flowing it is (no stalls), and a pass/fail verdict the content pipeline
// (M8) gates on.
//
// This is ANALYSIS/tooling — not the deterministic hot path — so it may use
// ordered maps/loops freely; it leans on the same simulateRound() the audit trail
// uses, so its verdict reflects the real engine, not an approximation.

import { simulateRound } from "../physics/simulate.js";
import { DEFAULT_CONSTANTS } from "../schemas/types.js";
import type { BallSpawnInfo, CourseDesc, PhysicsConstants } from "../schemas/types.js";

export interface DistributionParams {
  course: CourseDesc;
  /** Ball line-up (length defines the field size). */
  balls: BallSpawnInfo[];
  /** Fixed 32-byte server seed (the probe sweeps nonces, not seeds). */
  serverSeed: Uint8Array;
  /** Public client seed, e.g. "pool:id:day". */
  clientSeed: string;
  /** How many rounds (nonces) to sample. */
  runs: number;
  /** First nonce (default 0). */
  startNonce?: number;
  constants?: PhysicsConstants;
}

export interface FairnessReport {
  runs: number;
  ballCount: number;
  /** wins[ballId] — how many rounds each ball won (1st place). */
  wins: number[];
  /** winShare[ballId] = wins/runs. */
  winShare: number[];
  /** Fair share = 1/ballCount. */
  idealShare: number;
  /** Luckiest ball's share ÷ fair share — the headline "how rigged" number (1 = fair). */
  biasIndex: number;
  /** Pearson χ² of the win counts vs uniform (0 = perfectly uniform; grows with bias). */
  chiSquare: number;
  /** Fraction of rounds in which EVERY ball finished naturally (no forceFinish). */
  flowRate: number;
  /** Worst single ball's win share, and the most starved ball's share. */
  maxShare: number;
  minShare: number;
  avgDurationMs: number;
  maxDurationMs: number;
  /** True if no ball failed to win at least once. */
  everyBallWins: boolean;
}

// A finish time at/above the cap means the round ended via forceFinish (a stall),
// not a natural crossing. Natural races finish far below the cap, so a 1ms guard
// band cleanly separates the two.
const isStalled = (finishTimesMs: number[], cap: number): boolean => {
  let max = 0;
  for (const t of finishTimesMs) if (t > max) max = t;
  return max >= cap - 1;
};

/** Run `runs` rounds and summarise the fairness of the outcome distribution. */
export function fairnessReport(p: DistributionParams): FairnessReport {
  const constants = p.constants ?? DEFAULT_CONSTANTS;
  const startNonce = p.startNonce ?? 0;
  const n = p.balls.length;
  const wins = new Array<number>(n).fill(0);
  let naturalRounds = 0;
  let totalDurationMs = 0;
  let maxDurationMs = 0;

  for (let k = 0; k < p.runs; k++) {
    const rec = simulateRound({
      roundId: `bias-${startNonce + k}`,
      poolId: "bias-probe",
      course: p.course,
      balls: p.balls,
      seed: { serverSeed: p.serverSeed, clientSeed: p.clientSeed, nonce: startNonce + k },
      constants,
    });
    const ft = rec.result.finishTimesMs;
    const winnerId = rec.result.order[0]!;
    wins[winnerId] = wins[winnerId]! + 1;
    if (!isStalled(ft, constants.maxRaceMs)) naturalRounds++;
    const dur = ft[ft.length - 1] ?? 0;
    totalDurationMs += dur;
    if (dur > maxDurationMs) maxDurationMs = dur;
  }

  const idealShare = 1 / n;
  const expected = p.runs / n;
  const winShare = wins.map((w) => w / p.runs);
  let chiSquare = 0;
  for (const w of wins) chiSquare += ((w - expected) * (w - expected)) / expected;
  const maxShare = Math.max(...winShare);
  const minShare = Math.min(...winShare);

  return {
    runs: p.runs,
    ballCount: n,
    wins,
    winShare,
    idealShare,
    biasIndex: maxShare / idealShare,
    chiSquare,
    flowRate: naturalRounds / p.runs,
    maxShare,
    minShare,
    avgDurationMs: totalDurationMs / p.runs,
    maxDurationMs,
    everyBallWins: wins.every((w) => w > 0),
  };
}

export interface FairnessThresholds {
  /** Max allowed biasIndex (luckiest ÷ fair). e.g. 1.8 ⇒ no ball may win >1.8× its fair share. */
  maxBiasIndex: number;
  /** Min fraction of rounds that must finish without any stall. */
  minFlowRate: number;
  /** Require every ball to win at least once over the sample. */
  requireEveryBallWins: boolean;
}

export const DEFAULT_THRESHOLDS: FairnessThresholds = {
  maxBiasIndex: 1.8,
  minFlowRate: 0.99,
  requireEveryBallWins: true,
};

export interface CourseVerdict {
  ok: boolean;
  reasons: string[];
  report: FairnessReport;
}

/**
 * Pass/fail a course on fairness + flow. The content pipeline (M8) gates on this;
 * the verdict is advisory tooling, never part of round consensus.
 */
export function assessFairness(
  p: DistributionParams,
  thresholds: FairnessThresholds = DEFAULT_THRESHOLDS,
): CourseVerdict {
  const report = fairnessReport(p);
  const reasons: string[] = [];
  if (report.biasIndex > thresholds.maxBiasIndex) {
    reasons.push(
      `bias too high: luckiest ball wins ${(report.maxShare * 100).toFixed(1)}% ` +
        `(${report.biasIndex.toFixed(2)}× fair; max ${thresholds.maxBiasIndex}×)`,
    );
  }
  if (report.flowRate < thresholds.minFlowRate) {
    reasons.push(
      `flow too low: ${(report.flowRate * 100).toFixed(1)}% of rounds finished cleanly ` +
        `(min ${(thresholds.minFlowRate * 100).toFixed(0)}%)`,
    );
  }
  if (thresholds.requireEveryBallWins && !report.everyBallWins) {
    const starved = report.wins.map((w, i) => (w === 0 ? i : -1)).filter((i) => i >= 0);
    reasons.push(`starved balls (never win over ${report.runs} rounds): ${starved.join(", ")}`);
  }
  return { ok: reasons.length === 0, reasons, report };
}
