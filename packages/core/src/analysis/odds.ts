// Market pricing (spec 00/06: RTP via payout MULTIPLIERS, never seed manipulation).
// Monte-Carlo a course over many seeds to estimate each market's outcome
// probabilities, then turn them into payout multipliers at a target RTP. Two
// lessons from project 1 are baked in:
//   • R17 — thin markets (a ball that won 0/N, or the 40320-wide exactOrder) cannot
//     be priced from raw frequency. We use a Beta-Binomial posterior (add a uniform
//     prior) so every outcome gets a positive probability, and cap the multiplier.
//   • R18 — the MC accumulator is order-independent integer counts, so the work can
//     be sharded across N workers and merged with `mergeMarketCounts` without ever
//     changing the result (worker count is an operational knob, not a result input).
//
// Pure arithmetic only (+,-,*,/), so it stays inside the determinism envelope.

import { simulateRound } from "../physics/simulate.js";
import { DEFAULT_CONSTANTS } from "../schemas/types.js";
import type { BallSpawnInfo, CourseDesc, PhysicsConstants } from "../schemas/types.js";

export interface OddsParams {
  course: CourseDesc;
  balls: BallSpawnInfo[];
  serverSeed: Uint8Array;
  clientSeed: string;
  runs: number;
  startNonce?: number;
  constants?: PhysicsConstants;
}

/** Order-independent integer tallies over MC runs (the shardable accumulator, R18). */
export interface MarketCounts {
  runs: number;
  ballCount: number;
  /** winner[i] = times ball i finished 1st. */
  winner: number[];
  /** top3[i] = times ball i finished in the first three. */
  top3: number[];
}

/** Merge two count shards (R18: associative + commutative, so worker order can't matter). */
export function mergeMarketCounts(a: MarketCounts, b: MarketCounts): MarketCounts {
  if (a.ballCount !== b.ballCount) throw new Error("mergeMarketCounts: ballCount mismatch");
  return {
    runs: a.runs + b.runs,
    ballCount: a.ballCount,
    winner: a.winner.map((w, i) => w + b.winner[i]!),
    top3: a.top3.map((t, i) => t + b.top3[i]!),
  };
}

/** Tally winner/top3 outcomes over a nonce range (one MC shard). */
export function estimateMarketCounts(p: OddsParams): MarketCounts {
  const constants = p.constants ?? DEFAULT_CONSTANTS;
  const startNonce = p.startNonce ?? 0;
  const n = p.balls.length;
  const winner = new Array<number>(n).fill(0);
  const top3 = new Array<number>(n).fill(0);

  for (let k = 0; k < p.runs; k++) {
    const rec = simulateRound({
      roundId: `odds-${startNonce + k}`,
      poolId: "odds",
      course: p.course,
      balls: p.balls,
      seed: { serverSeed: p.serverSeed, clientSeed: p.clientSeed, nonce: startNonce + k },
      constants,
    });
    const order = rec.result.order;
    winner[order[0]!] = winner[order[0]!]! + 1;
    for (let place = 0; place < 3 && place < order.length; place++) {
      const id = order[place]!;
      top3[id] = top3[id]! + 1;
    }
  }
  return { runs: p.runs, ballCount: n, winner, top3 };
}

export interface PricingConfig {
  /** Target return-to-player (e.g. 0.96 ⇒ 4% house edge). Every priced bet has this EV. */
  rtp: number;
  /** Beta prior strength (pseudo-counts spread uniformly across outcomes). Higher ⇒ more shrinkage toward the base rate. */
  priorStrength: number;
  /** Hard cap on a payout multiplier (R17 — keeps a thin/0-frequency outcome from paying absurdly). */
  maxMultiplier: number;
}

export const DEFAULT_PRICING: PricingConfig = { rtp: 0.96, priorStrength: 1, maxMultiplier: 50 };

export interface MarketPrice {
  ballId: number;
  /** Beta-Binomial posterior probability of the outcome (always > 0). */
  probability: number;
  /** Payout multiplier = clamp(rtp / probability, ≤ maxMultiplier). */
  multiplier: number;
  /** Realized EV of a unit stake on this outcome = probability × multiplier (≈ rtp unless capped). */
  ev: number;
}

/**
 * Price a per-ball market (winner or top3) from its counts. `outcomesPerRun` is how
 * many balls satisfy the market in one run (1 for winner, 3 for top3) — it sets the
 * uniform base rate the prior shrinks toward.
 */
function priceMarket(counts: number[], runs: number, outcomesPerRun: number, cfg: PricingConfig): MarketPrice[] {
  const n = counts.length;
  const alpha = cfg.priorStrength; // pseudo-count per ball
  // Posterior mean of a Beta-Binomial with a uniform prior whose mass matches the
  // base rate: p_i = (count_i + alpha * baseRate) / (runs + alpha), baseRate = outcomesPerRun/n.
  const baseRate = outcomesPerRun / n;
  return counts.map((count, ballId) => {
    const probability = (count + alpha * baseRate) / (runs + alpha);
    const raw = cfg.rtp / probability;
    const multiplier = raw > cfg.maxMultiplier ? cfg.maxMultiplier : raw;
    return { ballId, probability, multiplier, ev: probability * multiplier };
  });
}

export const priceWinnerMarket = (c: MarketCounts, cfg: PricingConfig = DEFAULT_PRICING): MarketPrice[] =>
  priceMarket(c.winner, c.runs, 1, cfg);

export const priceTop3Market = (c: MarketCounts, cfg: PricingConfig = DEFAULT_PRICING): MarketPrice[] =>
  priceMarket(c.top3, c.runs, 3, cfg);

/** Convenience: counts + both priced markets in one pass. */
export interface OddsBook {
  counts: MarketCounts;
  winner: MarketPrice[];
  top3: MarketPrice[];
}
export function buildOddsBook(p: OddsParams, cfg: PricingConfig = DEFAULT_PRICING): OddsBook {
  const counts = estimateMarketCounts(p);
  return { counts, winner: priceWinnerMarket(counts, cfg), top3: priceTop3Market(counts, cfg) };
}
