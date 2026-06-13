// Pool odds (spec 00/06: RTP via multipliers). Odds are an AGGREGATE property of a
// pool's course, not of a single round, so we Monte-Carlo once per pool from a fixed
// sample seed and cache the book. The betting surface reads from here. (A live
// operator re-runs this when content changes; R18's shardable counts make scaling
// the MC a knob, not a result input.)

import {
  buildOddsBook,
  buildDemoCourse,
  DEFAULT_PRICING,
  type BallSpawnInfo,
  type ContentPool,
  type CourseDesc,
  type OddsBook,
  type PricingConfig,
} from "@marbles-race/core";
import type { ContentStore } from "../storage/types.js";

export interface OddsServiceOptions {
  courseFor?: (pool: ContentPool) => CourseDesc;
  runs?: number;
  pricing?: PricingConfig;
  /** Fixed 32-byte sample seed → deterministic, cacheable odds. */
  sampleSeed?: Uint8Array;
}

export class OddsService {
  private readonly cache = new Map<string, OddsBook>();
  private readonly courseFor: (pool: ContentPool) => CourseDesc;
  private readonly runs: number;
  private readonly pricing: PricingConfig;
  private readonly sampleSeed: Uint8Array;

  constructor(private readonly content: ContentStore, opts: OddsServiceOptions = {}) {
    this.courseFor = opts.courseFor ?? (() => buildDemoCourse());
    this.runs = opts.runs ?? 200;
    this.pricing = opts.pricing ?? DEFAULT_PRICING;
    this.sampleSeed = opts.sampleSeed ?? new Uint8Array(32).map((_, i) => (i * 9 + 1) & 0xff);
  }

  /** The cached odds book for a pool (computed on first request), or undefined if unknown. */
  bookFor(poolId: string): OddsBook | undefined {
    const cached = this.cache.get(poolId);
    if (cached) return cached;
    const pool = this.content.pool(poolId);
    if (!pool) return undefined;
    const course = this.courseFor(pool);
    const balls: BallSpawnInfo[] = pool.balls.slice(0, pool.ballCount).map((ballDef, id) => ({ id, ballDef }));
    const book = buildOddsBook(
      { course, balls, serverSeed: this.sampleSeed, clientSeed: `pool:${poolId}:odds`, runs: this.runs },
      this.pricing,
    );
    this.cache.set(poolId, book);
    return book;
  }
}
