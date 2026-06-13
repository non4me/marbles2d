// Server-seed rotation as a REVERSE HASH CHAIN (spec 06 "server-seed rotation +
// pre-commit hash chain"). A single public `anchor` commits to every future
// server seed at once, so the operator cannot adaptively pick a seed after seeing
// bets: seeds[i] = sha256(seeds[i+1]), the anchor = seeds[0] is published up front,
// and round k consumes seeds[k]. Because sha256(seeds[k]) === seeds[k-1], revealing
// a round's seed both (a) matches that round's per-round commitment from core
// (`commit(serverSeed) === "sha256:" + seeds[k-1]`) and (b) chains back to the
// anchor — anyone can walk the revealed seeds and verify the whole rotation.
//
// The terminal seed is the one true secret (node crypto); the chain is then
// deterministic. We hash with core's pure-TS sha256 so the open-source verifier
// checks the exact same bytes the backend produced.

import { randomBytes } from "node:crypto";
import { sha256, toHex, fromHex } from "@marbles-race/core";

export interface ConsumedSeed {
  /** Position in the chain (round index within this chain). */
  index: number;
  /** The 32-byte server seed for this round (secret until revealed post-round). */
  serverSeed: Uint8Array;
  /** Pre-round commitment, "sha256:<hex>" — equals seeds[index-1], already public. */
  commitment: string;
}

/** An exhausted reverse hash chain of server seeds. */
export class SeedChain {
  private readonly seeds: Uint8Array[];
  private cursor = 1; // index 0 is the public anchor; rounds use 1..length-1
  /** Public commitment to the entire chain, published before any round. */
  readonly anchor: string;

  constructor(length: number, tip: Uint8Array = new Uint8Array(randomBytes(32))) {
    if (!Number.isInteger(length) || length < 2) {
      throw new Error(`SeedChain length must be an integer ≥2 (got ${length})`);
    }
    const seeds = new Array<Uint8Array>(length);
    seeds[length - 1] = tip;
    for (let i = length - 2; i >= 0; i--) seeds[i] = sha256(seeds[i + 1]!);
    this.seeds = seeds;
    this.anchor = toHex(seeds[0]!);
  }

  /** How many seeds remain to be consumed. */
  get remaining(): number {
    return this.seeds.length - this.cursor;
  }

  /** Hand out the next server seed (+ its pre-round commitment). Throws when exhausted. */
  next(): ConsumedSeed {
    if (this.cursor >= this.seeds.length) throw new Error("SeedChain exhausted — rotate to a new chain");
    const index = this.cursor++;
    return { index, serverSeed: this.seeds[index]!, commitment: `sha256:${toHex(this.seeds[index - 1]!)}` };
  }

  /** Reveal a CONSUMED seed (post-round). Refuses indices not yet handed out — a
   * future seed must never leak, or the pre-commit guarantee collapses. */
  revealSeed(index: number): Uint8Array {
    if (index < 1 || index >= this.cursor) {
      throw new Error(`SeedChain.revealSeed: index ${index} is not a consumed round (cursor=${this.cursor})`);
    }
    return this.seeds[index]!;
  }
}

/**
 * Verify a revealed server seed against its predecessor in the chain: the predecessor
 * is either the previously-revealed seed or, for the first round, the anchor. This is
 * what a third party runs over the public reveal log to prove no seed was swapped.
 */
export function verifyChainLink(revealedSeedHex: string, predecessorHex: string): boolean {
  return toHex(sha256(fromHex(revealedSeedHex))) === predecessorHex;
}
