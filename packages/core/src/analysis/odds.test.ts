// The odds engine must: tally markets deterministically, merge shards order-
// independently (R18), price every outcome with a positive shrunk probability and a
// capped multiplier (R17), and hit the target RTP on uncapped bets.

import { describe, it, expect } from "vitest";
import {
  estimateMarketCounts,
  mergeMarketCounts,
  priceWinnerMarket,
  buildOddsBook,
  DEFAULT_PRICING,
  buildDemoCourse,
  DEMO_BALLS,
  type OddsParams,
} from "../index.js";

const serverSeed = new Uint8Array(32).map((_, i) => (i * 31 + 7) & 0xff);
const params = (runs: number, startNonce = 0): OddsParams => ({
  course: buildDemoCourse(), balls: DEMO_BALLS, serverSeed, clientSeed: "pool:demo:2026-06-07", runs, startNonce,
});

describe("estimateMarketCounts", () => {
  it("winner counts sum to runs; each top3 column sums to 3×runs", () => {
    const c = estimateMarketCounts(params(80));
    expect(c.winner.reduce((a, b) => a + b, 0)).toBe(80);
    expect(c.top3.reduce((a, b) => a + b, 0)).toBe(3 * 80); // 3 podium slots per run
    expect(c.ballCount).toBe(DEMO_BALLS.length);
  });

  it("is deterministic", () => {
    expect(estimateMarketCounts(params(40)).winner).toEqual(estimateMarketCounts(params(40)).winner);
  });
});

describe("mergeMarketCounts (R18: order-independent sharding)", () => {
  it("two shards merge to the same counts as one contiguous run, regardless of order", () => {
    const whole = estimateMarketCounts(params(60, 0));
    const shardA = estimateMarketCounts(params(25, 0));
    const shardB = estimateMarketCounts(params(35, 25));
    const ab = mergeMarketCounts(shardA, shardB);
    const ba = mergeMarketCounts(shardB, shardA);
    expect(ab.winner).toEqual(whole.winner);
    expect(ab.top3).toEqual(whole.top3);
    expect(ba.winner).toEqual(ab.winner); // commutative
  });
});

describe("pricing (R17: shrinkage + cap)", () => {
  it("gives every ball a positive probability and a capped multiplier — even a 0-win ball", () => {
    const counts = estimateMarketCounts(params(120));
    const winner = priceWinnerMarket(counts);
    for (const m of winner) {
      expect(m.probability).toBeGreaterThan(0);
      expect(m.multiplier).toBeGreaterThan(1);
      expect(m.multiplier).toBeLessThanOrEqual(DEFAULT_PRICING.maxMultiplier);
    }
    // a starved ball (0 wins in the biased demo course) still prices finitely.
    const zero = counts.winner.findIndex((w) => w === 0);
    if (zero >= 0) expect(winner[zero]!.probability).toBeGreaterThan(0);
  });

  it("every UNCAPPED winner bet realizes the target RTP", () => {
    const winner = priceWinnerMarket(estimateMarketCounts(params(120)), DEFAULT_PRICING);
    for (const m of winner) {
      if (m.multiplier < DEFAULT_PRICING.maxMultiplier - 1e-9) {
        expect(m.ev).toBeCloseTo(DEFAULT_PRICING.rtp, 6); // EV = p × (rtp/p) = rtp
      } else {
        expect(m.ev).toBeLessThanOrEqual(DEFAULT_PRICING.rtp + 1e-9); // capped ⇒ EV below target
      }
    }
  });

  it("buildOddsBook returns both markets sized to the field", () => {
    const book = buildOddsBook(params(40));
    expect(book.winner).toHaveLength(DEMO_BALLS.length);
    expect(book.top3).toHaveLength(DEMO_BALLS.length);
  });
});
