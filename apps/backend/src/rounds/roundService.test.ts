// The round generation pipeline end-to-end: a pool produces ready rounds whose
// provably-fair block is sound, the buffer refills on reserve, reveal exposes a
// seed that verifies against the published commitment, and the audit chain records
// every step intact. Determinism is pinned via a fixed seed-chain tip + clock.

import { describe, it, expect } from "vitest";
import { buildDemoRegistry, DEMO_POOL, commit, fromHex, recordingHash } from "@marbles-race/core";
import { AuditLog } from "../audit/auditLog.js";
import { SeedChain, verifyChainLink } from "../provablyFair/seedChain.js";
import { MemoryContentStore, MemoryRoundStore } from "../storage/memory.js";
import { RoundService } from "./roundService.js";

const TIP = new Uint8Array(32).map((_, i) => (i * 13 + 5) & 0xff);
const CLOCK = () => "2026-06-07T12:00:00.000Z";

function makeService(bufferTarget = 3) {
  const content = MemoryContentStore.from(buildDemoRegistry(), [DEMO_POOL]);
  const rounds = new MemoryRoundStore();
  const audit = new AuditLog();
  const service = new RoundService(content, rounds, audit, {
    bufferTarget,
    clock: CLOCK,
    seedChainFor: () => new SeedChain(64, TIP),
  });
  return { content, rounds, audit, service, poolId: DEMO_POOL.id };
}

describe("RoundService: buffer + generation", () => {
  it("refills the ready buffer to the target and audits each round, chain intact", async () => {
    const { rounds, audit, service, poolId } = makeService(3);
    expect(await service.refill(poolId)).toBe(3);
    expect(await rounds.readyCount(poolId)).toBe(3);
    expect((await audit.list()).filter((e) => e.type === "round_generated")).toHaveLength(3);
    expect(await audit.verify()).toBe(-1);
  });

  it("produces a well-formed, replayable recording per round", async () => {
    const { service, poolId } = makeService();
    const round = await service.generateRound(poolId);
    expect(round.status).toBe("ready");
    expect(round.recording.provablyFair.serverSeed).toBeNull(); // withheld pre-race
    expect(round.recording.provablyFair.commitment).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(round.recording.result.order).toHaveLength(DEMO_POOL.ballCount);
    expect(round.recording.frames.length).toBeGreaterThan(1);
  });

  it("is deterministic: same tip + clock ⇒ identical recording hash", async () => {
    const a = await makeService().service.generateRound(DEMO_POOL.id);
    const b = await makeService().service.generateRound(DEMO_POOL.id);
    expect(recordingHash(b.recording)).toBe(recordingHash(a.recording));
  });
});

describe("RoundService: reserve + reveal", () => {
  it("reserving a round refills the buffer behind it and audits the reservation", async () => {
    const { rounds, audit, service, poolId } = makeService(3);
    await service.refill(poolId);
    const reserved = await service.reserveNext(poolId);
    expect(reserved?.status).toBe("reserved");
    expect(await rounds.readyCount(poolId)).toBe(3); // topped back up
    expect((await audit.list()).some((e) => e.type === "round_reserved")).toBe(true);
  });

  it("reveal exposes a seed that verifies against the published commitment", async () => {
    const { service, poolId } = makeService();
    const round = await service.generateRound(poolId);
    const commitment = round.recording.provablyFair.commitment;
    const revealed = await service.reveal(round.roundId);
    const seedHex = revealed.recording.provablyFair.serverSeed;
    expect(seedHex).not.toBeNull();
    // commit(revealedSeed) reproduces the pre-published commitment …
    expect(commit(fromHex(seedHex!))).toBe(commitment);
    // … and the seed chains to its predecessor.
    expect(verifyChainLink(seedHex!, commitment.replace("sha256:", ""))).toBe(true);
    expect(revealed.status).toBe("settled");
  });
});
