// The verifier must PASS a genuine round and FAIL every tamper: a changed frame,
// a swapped seed, an unrevealed seed, or the wrong course. This is the third-party
// guarantee behind "provably fair".

import { describe, it, expect } from "vitest";
import { simulateRound, buildDemoCourse, DEMO_BALLS, toHex, type Recording } from "@marbles-race/core";
import { verifyRound } from "./verify.js";

const course = buildDemoCourse();
const serverSeed = new Uint8Array(32).map((_, i) => i & 0xff);
const recording = (): Recording =>
  simulateRound({
    roundId: "verify-0",
    poolId: "demo",
    course,
    balls: DEMO_BALLS,
    seed: { serverSeed, clientSeed: "pool:demo:2026-06-07", nonce: 0 },
    revealSeed: true,
  });

const failed = (r: ReturnType<typeof verifyRound>): string[] =>
  r.checks.filter((c) => !c.ok).map((c) => c.name);

describe("verifyRound", () => {
  it("PASSES a genuine, revealed round (every check green)", () => {
    const res = verifyRound(course, recording());
    expect(res.ok).toBe(true);
    expect(failed(res)).toEqual([]);
  });

  it("FAILS when a single frame is altered (recordingHash diverges)", () => {
    const rec = structuredClone(recording());
    rec.frames[5]!.balls[0]!.x += 0.5;
    const res = verifyRound(course, rec);
    expect(res.ok).toBe(false);
    expect(failed(res)).toContain("recordingHash reproduces");
  });

  it("FAILS when the revealed seed doesn't match the commitment", () => {
    const rec = structuredClone(recording());
    rec.provablyFair.serverSeed = toHex(new Uint8Array(32).fill(0x99)); // wrong seed
    const res = verifyRound(course, rec);
    expect(res.ok).toBe(false);
    expect(failed(res)).toContain("commitment binds the revealed seed");
    expect(failed(res)).toContain("recordingHash reproduces");
  });

  it("FAILS (and short-circuits) when the seed is not yet revealed", () => {
    const rec = structuredClone(recording());
    rec.provablyFair.serverSeed = null;
    const res = verifyRound(course, rec);
    expect(res.ok).toBe(false);
    expect(failed(res)).toContain("server seed revealed");
  });

  it("FAILS when the course geometry doesn't match the recording", () => {
    const tampered = structuredClone(course);
    tampered.colliders.push({ kind: "circle", center: { x: 400, y: 1200 }, radius: 30, restitution: 0.5, friction: 0 });
    const res = verifyRound(tampered, recording());
    expect(res.ok).toBe(false);
    expect(failed(res)).toContain("course hash matches recording");
  });
});
