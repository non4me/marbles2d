// The round pipeline on a PROCEDURALLY-GENERATED course (trackgen, spec 07). A
// generatable pool (start + finish segments) gets a fresh course per round, derived
// from the round's provably-fair inputs. This proves the key property: a verifier
// holding only the public inputs + the revealed server seed can REGENERATE the exact
// course and reproduce the recording byte-for-byte.

import { describe, it, expect } from "vitest";
import {
  GENERATED_POOL, buildGeneratedRegistry, clientSeed, recordingHash, courseHash,
  simulateRound, generateTrack, deriveTrackgenSeed, fromHex, commit,
} from "@marbles-race/core";
import { AuditLog } from "../audit/auditLog.js";
import { SeedChain } from "../provablyFair/seedChain.js";
import { MemoryContentStore, MemoryRoundStore } from "../storage/memory.js";
import { RoundService } from "./roundService.js";
import { makeCourseProvider, isGeneratable } from "./courseProvider.js";

const TIP = new Uint8Array(32).map((_, i) => (i * 31 + 5) & 0xff);
const CLOCK = "2026-06-07T12:00:00.000Z";

function buildService() {
  const registry = buildGeneratedRegistry();
  const content = MemoryContentStore.from(registry, [GENERATED_POOL]);
  const rounds = new MemoryRoundStore();
  const service = new RoundService(content, rounds, new AuditLog(), {
    bufferTarget: 1, clock: () => CLOCK, seedChainFor: () => new SeedChain(16, TIP),
    courseFor: makeCourseProvider(registry),
  });
  return { registry, service };
}

describe("trackgen-backed round pipeline", () => {
  it("recognises the generated pool as procedurally generatable", () => {
    expect(isGeneratable(GENERATED_POOL, buildGeneratedRegistry())).toBe(true);
  });

  it("generates a round on a generated course, reproducible from public inputs", async () => {
    const { registry, service } = buildService();
    const round = await service.generateRound(GENERATED_POOL.id);

    // the course is a procedurally-generated one, with one spawn per ball, and it flowed.
    expect(round.recording.course.id).toMatch(/^gen:cp_generated/);
    expect(round.recording.balls).toHaveLength(GENERATED_POOL.ballCount);
    expect(Math.max(...round.recording.result.finishTimesMs)).toBeLessThan(89_000);

    // reveal the seed (commitment must match), then REGENERATE the course independently.
    const revealed = await service.reveal(round.roundId);
    const serverSeedHex = revealed.recording.provablyFair.serverSeed!;
    expect(commit(fromHex(serverSeedHex))).toBe(revealed.recording.provablyFair.commitment);

    const cs = clientSeed(GENERATED_POOL.id, "2026-06-07");
    const seed = deriveTrackgenSeed(fromHex(serverSeedHex), cs, round.index);
    const course = generateTrack({ seed, pool: GENERATED_POOL, registry }).course;
    expect(courseHash(course)).toBe(round.recording.course.hash);

    // re-simulate with the regenerated course → byte-identical recording (seed still withheld).
    const replay = simulateRound({
      roundId: round.roundId, poolId: GENERATED_POOL.id, course,
      balls: round.recording.balls,
      seed: { serverSeed: fromHex(serverSeedHex), clientSeed: cs, nonce: round.index },
    });
    expect(recordingHash(replay)).toBe(recordingHash(round.recording));
  });
});
