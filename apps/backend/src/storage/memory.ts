// In-memory storage (D3). Plain Maps behind the storage interfaces — enough to run
// and test the full round lifecycle; swapped for Postgres/Redis/S3 later without
// touching callers.

import type { ContentPool, ContentRegistry } from "@marbles-race/core";
import type { ContentStore, Round, RoundStore } from "./types.js";

export class MemoryContentStore implements ContentStore {
  constructor(
    private readonly reg: ContentRegistry,
    private readonly pools: Map<string, ContentPool>,
  ) {}

  static from(registry: ContentRegistry, pools: ContentPool[]): MemoryContentStore {
    // clone each pool so a roster override never mutates the shared fixture objects.
    return new MemoryContentStore(registry, new Map(pools.map((p) => [p.id, { ...p }])));
  }

  registry(): ContentRegistry {
    return this.reg;
  }
  pool(poolId: string): ContentPool | undefined {
    return this.pools.get(poolId);
  }
  activePools(): ContentPool[] {
    return [...this.pools.values()].filter((p) => p.status === "active");
  }
  setPoolBalls(poolId: string, balls: string[]): void {
    const p = this.pools.get(poolId);
    if (p) this.pools.set(poolId, { ...p, balls });
  }
}

export class MemoryRoundStore implements RoundStore {
  private readonly rounds = new Map<string, Round>();
  /** Insertion-ordered ready queue per pool (FIFO buffer). */
  private readonly readyByPool = new Map<string, string[]>();

  async put(round: Round): Promise<void> {
    this.rounds.set(round.roundId, round);
    if (round.status === "ready") {
      const q = this.readyByPool.get(round.poolId) ?? [];
      q.push(round.roundId);
      this.readyByPool.set(round.poolId, q);
    }
  }

  async get(roundId: string): Promise<Round | undefined> {
    return this.rounds.get(roundId);
  }

  async readyCount(poolId: string): Promise<number> {
    return this.readyByPool.get(poolId)?.length ?? 0;
  }

  async peekReady(poolId: string): Promise<Round | undefined> {
    const head = this.readyByPool.get(poolId)?.[0];
    return head === undefined ? undefined : this.rounds.get(head);
  }

  async reserveNext(poolId: string, at: string): Promise<Round | undefined> {
    const q = this.readyByPool.get(poolId);
    const roundId = q?.shift();
    if (roundId === undefined) return undefined;
    const round = this.rounds.get(roundId)!;
    const reserved: Round = { ...round, status: "reserved", reservedAt: at };
    this.rounds.set(roundId, reserved);
    return reserved;
  }

  async reveal(roundId: string, serverSeedHex: string, at: string): Promise<Round> {
    const round = this.rounds.get(roundId);
    if (!round) throw new Error(`reveal: unknown round ${roundId}`);
    const revealed: Round = {
      ...round,
      status: "settled",
      settledAt: at,
      recording: { ...round.recording, provablyFair: { ...round.recording.provablyFair, serverSeed: serverSeedHex } },
    };
    this.rounds.set(roundId, revealed);
    return revealed;
  }

  async list(poolId?: string): Promise<Round[]> {
    const all = [...this.rounds.values()];
    return poolId ? all.filter((r) => r.poolId === poolId) : all;
  }
}
