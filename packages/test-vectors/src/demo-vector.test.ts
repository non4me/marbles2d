// Cross-engine determinism GATE. Re-derives the demo race from the frozen public
// inputs in marbles2d-demo-v1.json and asserts the canonical recordingHash (and
// the human-checkable result) match byte-for-bit. This is the "same on every
// machine" half of the determinism promise: when a future port (Go/Python/Rust)
// or a refactor changes a single ULP anywhere in physics/RNG/seed/serialization,
// recordingHash diverges and this test goes red. If a change is INTENTIONAL,
// regenerate the vector and bump coreVersion in the same commit — never silently.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import {
  simulateRound,
  recordingHash,
  courseHash,
  buildDemoCourse,
  DEMO_BALLS,
  fromHex,
  SIMULATOR_VERSION,
} from "@marbles-race/core";

interface GoldenVector {
  coreVersion: string;
  seed: { serverSeedHex: string; clientSeed: string; nonce: number };
  course: { id: string; version: number; hash: string };
  result: { order: number[]; finishTimesMs: number[] };
  counts: { frames: number; events: number };
  recordingHash: string;
}

const vectorPath = fileURLToPath(new URL("./vectors/marbles2d-demo-v1.json", import.meta.url));
const golden = JSON.parse(readFileSync(vectorPath, "utf8")) as GoldenVector;

describe("golden vector: marbles2d-demo-v1", () => {
  const course = buildDemoCourse();
  const rec = simulateRound({
    roundId: "golden-demo-0",
    poolId: "marbles2d-demo",
    course,
    balls: DEMO_BALLS,
    seed: {
      serverSeed: fromHex(golden.seed.serverSeedHex),
      clientSeed: golden.seed.clientSeed,
      nonce: golden.seed.nonce,
    },
    revealSeed: true,
  });

  it("the engine version still matches the vector (intentional changes must re-freeze)", () => {
    expect(SIMULATOR_VERSION).toBe(golden.coreVersion);
  });

  it("the demo course geometry is unchanged (course hash pinned)", () => {
    expect(course.id).toBe(golden.course.id);
    expect(courseHash(course)).toBe(golden.course.hash);
  });

  it("the finishing order and times reproduce exactly", () => {
    expect(rec.result.order).toEqual(golden.result.order);
    expect(rec.result.finishTimesMs).toEqual(golden.result.finishTimesMs);
  });

  it("frame/event counts reproduce exactly", () => {
    expect(rec.frames.length).toBe(golden.counts.frames);
    expect(rec.events.length).toBe(golden.counts.events);
  });

  it("the canonical recordingHash reproduces byte-for-byte", () => {
    expect(recordingHash(rec)).toBe(golden.recordingHash);
  });
});
