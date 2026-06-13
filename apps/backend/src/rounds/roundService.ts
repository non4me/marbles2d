// Round generation service (spec 02 "Lifecycle раунда" + "Buffer of ready rounds").
// The provably-fair pipeline, end to end:
//   pool → next server seed from the chain → composite seed (HMAC) → course →
//   simulateRound → recording (commitment published, serverSeed withheld) → store +
//   audit. A pool keeps a small buffer of ready rounds; reserving one (for a host)
//   refills it. After the race, reveal() exposes the server seed and audits it.
//
// The course provider and clock are injected: trackgen replaces `courseFor` later,
// and tests pin time. Payouts are the host's job — we only produce the authoritative
// result.

import {
  simulateRound,
  clientSeed,
  recordingHash,
  courseHash,
  buildDemoCourse,
  toHex,
  fromHex,
  type BallSpawnInfo,
  type ContentPool,
  type CourseDesc,
} from "@marbles-race/core";
import type { AuditSink } from "../audit/auditLog.js";
import { SeedChain } from "../provablyFair/seedChain.js";
import type { ContentStore, Round, RoundStore } from "../storage/types.js";

/** The provably-fair inputs a course provider may use to derive a per-round (e.g. generated) track. */
export interface CourseContext {
  serverSeed: Uint8Array;
  clientSeed: string;
  nonce: number;
}

export interface RoundServiceOptions {
  /** Track provider for a pool. Defaults to the demo course; a trackgen provider swaps in here. */
  courseFor?: (pool: ContentPool, ctx: CourseContext) => CourseDesc;
  /** Timestamp source (ISO). Injected so tests are deterministic. */
  clock?: () => string;
  /** Length of a freshly-minted per-pool seed chain. */
  chainLength?: number;
  /** Target ready-round buffer depth per pool (spec: 3–5). */
  bufferTarget?: number;
  /** Seed-chain factory per pool. Injected so tests pin the chain tip (determinism). */
  seedChainFor?: (poolId: string) => SeedChain;
}

const dayOf = (iso: string): string => iso.slice(0, 10); // YYYY-MM-DD

export class RoundService {
  private readonly chains = new Map<string, SeedChain>();
  private readonly courseFor: (pool: ContentPool, ctx: CourseContext) => CourseDesc;
  private readonly clock: () => string;
  private readonly makeChain: (poolId: string) => SeedChain;
  readonly bufferTarget: number;

  constructor(
    private readonly content: ContentStore,
    private readonly rounds: RoundStore,
    private readonly audit: AuditSink,
    opts: RoundServiceOptions = {},
  ) {
    this.courseFor = opts.courseFor ?? (() => buildDemoCourse());
    this.clock = opts.clock ?? (() => new Date().toISOString());
    const chainLength = opts.chainLength ?? 256;
    this.makeChain = opts.seedChainFor ?? (() => new SeedChain(chainLength));
    this.bufferTarget = opts.bufferTarget ?? 5;
  }

  /** The per-pool seed chain (created lazily). Its anchor is the public rotation commitment. */
  private chain(poolId: string): SeedChain {
    let c = this.chains.get(poolId);
    if (!c) {
      c = this.makeChain(poolId);
      this.chains.set(poolId, c);
    }
    return c;
  }

  /** The public seed-chain anchor for a pool, for the provably-fair surface. */
  anchorFor(poolId: string): string {
    return this.chain(poolId).anchor;
  }

  /** Generate ONE ready round for a pool and persist + audit it. */
  async generateRound(poolId: string): Promise<Round> {
    const pool = this.content.pool(poolId);
    if (!pool) throw new Error(`generateRound: unknown pool ${poolId}`);
    if (pool.status !== "active") throw new Error(`generateRound: pool ${poolId} is "${pool.status}", not active`);

    const at = this.clock();
    const { index, serverSeed } = this.chain(poolId).next();
    const cs = clientSeed(poolId, dayOf(at));
    const course = this.courseFor(pool, { serverSeed, clientSeed: cs, nonce: index });
    const balls: BallSpawnInfo[] = pool.balls.slice(0, pool.ballCount).map((ballDef, id) => ({ id, ballDef }));
    if (balls.length !== course.spawns.length) {
      throw new Error(`generateRound: pool ${poolId} has ${balls.length} balls but the course has ${course.spawns.length} spawns`);
    }

    const roundId = `${poolId}:r${index}`;
    const recording = simulateRound({
      roundId,
      poolId,
      course,
      balls,
      seed: { serverSeed, clientSeed: cs, nonce: index },
      revealSeed: false, // commitment published now; the seed is revealed post-race
    });

    // serverSeedHex is persisted (server-only) so the exact course can be regenerated
    // for replay/reveal across restarts, independent of the in-memory seed chain.
    const round: Round = { roundId, poolId, index, status: "ready", recording, createdAt: at, serverSeedHex: toHex(serverSeed) };
    await this.rounds.put(round);
    await this.audit.append("round_generated", {
      roundId, poolId, index,
      commitment: recording.provablyFair.commitment,
      clientSeed: recording.provablyFair.clientSeed,
      courseHash: courseHash(course),
      recordingHash: recordingHash(recording),
      winner: recording.result.order[0],
    }, at);
    return round;
  }

  /** Top the pool's ready buffer back up to the target depth. Returns rounds generated. */
  async refill(poolId: string): Promise<number> {
    let made = 0;
    while ((await this.rounds.readyCount(poolId)) < this.bufferTarget && this.chain(poolId).remaining > 0) {
      await this.generateRound(poolId);
      made++;
    }
    return made;
  }

  /** Reserve the next ready round for a host, audit it, and refill the buffer. */
  async reserveNext(poolId: string): Promise<Round | undefined> {
    const at = this.clock();
    const round = await this.rounds.reserveNext(poolId, at);
    if (round) await this.audit.append("round_reserved", { roundId: round.roundId, poolId }, at);
    await this.refill(poolId);
    return round;
  }

  /** Regenerate the exact course a round ran on (deterministic from its server seed).
   * Uses the persisted per-round seed when available (works across restarts); falls
   * back to the in-memory chain. For demo pools the provider ignores the seed. This
   * exposes only the course geometry, never the seed — safe to call pre-reveal. */
  courseForRound(round: Round): CourseDesc {
    const pool = this.content.pool(round.poolId);
    if (!pool) throw new Error(`courseForRound: unknown pool ${round.poolId}`);
    const pf = round.recording.provablyFair;
    const seedHex = round.serverSeedHex ?? pf.serverSeed
      ?? (round.index < this.chain(round.poolId).remaining + 1 ? toHex(this.chain(round.poolId).revealSeed(round.index)) : undefined);
    const serverSeed = seedHex ? fromHex(seedHex) : new Uint8Array(32);
    return this.courseFor(pool, { serverSeed, clientSeed: pf.clientSeed, nonce: round.index });
  }

  /** Post-race: reveal the round's server seed (sets it on the recording) and audit it. */
  async reveal(roundId: string): Promise<Round> {
    const existing = await this.rounds.get(roundId);
    if (!existing) throw new Error(`reveal: unknown round ${roundId}`);
    const at = this.clock();
    // Prefer the persisted per-round seed (correct across restarts); fall back to the
    // in-memory chain for rounds generated this process (e.g. the in-memory store).
    const seedHex = existing.serverSeedHex ?? toHex(this.chain(existing.poolId).revealSeed(existing.index));
    const revealed = await this.rounds.reveal(roundId, seedHex, at);
    await this.audit.append("seed_revealed", {
      roundId, serverSeed: seedHex, commitment: revealed.recording.provablyFair.commitment,
    }, at);
    return revealed;
  }
}
