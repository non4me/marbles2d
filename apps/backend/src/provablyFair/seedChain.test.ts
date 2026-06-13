// The seed chain is the rotation-integrity backbone: a single anchor commits to
// every future server seed, each revealed seed hashes to its predecessor, and a
// future seed can never be revealed early. If any of this breaks, the
// "operator can't pick a seed after seeing bets" guarantee is gone.

import { describe, it, expect } from "vitest";
import { commit, fromHex, toHex } from "@marbles-race/core";
import { SeedChain, verifyChainLink } from "./seedChain.js";

const TIP = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);

describe("SeedChain", () => {
  it("a fixed terminal seed yields a deterministic anchor", () => {
    expect(new SeedChain(16, TIP).anchor).toBe(new SeedChain(16, TIP).anchor);
  });

  it("each consumed seed hashes to its predecessor (chains back to the anchor)", () => {
    const chain = new SeedChain(8, TIP);
    let predecessor = chain.anchor; // seeds[0]
    for (let k = 1; k < 8; k++) {
      const consumed = chain.next();
      expect(consumed.index).toBe(k);
      // the chain link: sha256(seed_k) === predecessor
      expect(verifyChainLink(toHex(consumed.serverSeed), predecessor)).toBe(true);
      // and the per-round commitment matches core's commit(serverSeed)
      expect(consumed.commitment).toBe(commit(consumed.serverSeed));
      expect(consumed.commitment).toBe(`sha256:${predecessor}`);
      predecessor = toHex(consumed.serverSeed);
    }
  });

  it("refuses to reveal a seed that hasn't been consumed yet", () => {
    const chain = new SeedChain(8, TIP);
    chain.next(); // consume index 1
    expect(() => chain.revealSeed(1)).not.toThrow();
    expect(() => chain.revealSeed(2)).toThrow(/not a consumed round/); // future
    expect(() => chain.revealSeed(0)).toThrow(); // the anchor is not a round
  });

  it("exhausts cleanly and rejects a degenerate length", () => {
    const chain = new SeedChain(3, TIP);
    chain.next();
    chain.next();
    expect(chain.remaining).toBe(0);
    expect(() => chain.next()).toThrow(/exhausted/);
    expect(() => new SeedChain(1, TIP)).toThrow(/≥2/);
  });

  it("a tampered reveal fails the chain check", () => {
    const chain = new SeedChain(4, TIP);
    const c = chain.next();
    const forged = toHex(fromHex(toHex(c.serverSeed)).map((b) => b ^ 0x01));
    expect(verifyChainLink(forged, c.commitment.replace("sha256:", ""))).toBe(false);
  });
});
