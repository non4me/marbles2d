// Storage interfaces (spec 02). The backend depends on these, not on a concrete
// DB — decision D3: an in-memory implementation ships first; Postgres/Redis/S3
// slot in behind the same interfaces at the persistence pass without touching the
// round/pool logic. (Redis = the ready-round buffer; Postgres = round metadata +
// audit; S3 = long-term recording export.)

import type { ContentPool, ContentRegistry, Recording } from "@marbles-race/core";

/** A prepared round: its recording + lifecycle state. The recording's provablyFair
 * block holds the commitment; serverSeed stays null until the round is revealed. */
export interface Round {
  roundId: string;
  poolId: string;
  /** Seed-chain index / nonce for this round. */
  index: number;
  status: "ready" | "reserved" | "settled";
  recording: Recording;
  createdAt: string;
  reservedAt?: string;
  settledAt?: string;
  /** The round's server seed (hex), persisted from generation. SERVER-ONLY — never
   * serialized to clients (the recording's provablyFair.serverSeed stays null until
   * reveal). Lets the backend regenerate the exact course for replay/reveal across
   * restarts, independent of the in-memory seed chain. */
  serverSeedHex?: string;
}

/** Published content + the pools that draw from it (spec 04). */
export interface ContentStore {
  /** Registry view used by the round generator + validators. */
  registry(): ContentRegistry;
  pool(poolId: string): ContentPool | undefined;
  activePools(): ContentPool[];
  /** Override which ball-defs race in a pool (cosmetic only — physics is identical per
   *  ADR-004). Applied at boot from the persisted roster and on admin roster edits. */
  setPoolBalls(poolId: string, balls: string[]): void;
}

/** Round buffer + history (Redis ready-buffer + Postgres metadata, behind one face).
 * Async so a real DB/cache slots in behind the same interface (D3); the in-memory
 * impl just resolves immediately. */
export interface RoundStore {
  put(round: Round): Promise<void>;
  get(roundId: string): Promise<Round | undefined>;
  /** Count of ready (un-reserved) rounds for a pool — the buffer level. */
  readyCount(poolId: string): Promise<number>;
  /** Look at the next ready round WITHOUT reserving it (for current-round snapshots). */
  peekReady(poolId: string): Promise<Round | undefined>;
  /** Reserve the oldest ready round for a pool (FIFO), or undefined if the buffer is empty. */
  reserveNext(poolId: string, at: string): Promise<Round | undefined>;
  /** Reveal a round's server seed post-race (sets recording.provablyFair.serverSeed). */
  reveal(roundId: string, serverSeedHex: string, at: string): Promise<Round>;
  list(poolId?: string): Promise<Round[]>;
}
