// Round-trip gate for the generated JSON Schemas (spec 04). The schemas in
// packages/core/schema/ are generated FROM the TS types; this proves they are
// faithful: every valid demo artifact (and a real Recording) validates against its
// schema, and a payload that breaks an invariant the schema encodes (ADR-004
// physicsOverride, additionalProperties) is rejected. If the types change and the
// schemas aren't regenerated, the fixtures drift from the committed schema and
// this fails — the signal to re-run `pnpm gen:schemas`.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import {
  simulateRound,
  buildDemoCourse,
  DEMO_BALLS,
  DEMO_SEGMENTS,
  DEMO_OBSTACLES,
  DEMO_BALL_DEFS,
  DEMO_POOL,
} from "../index.js";

const schemaDir = fileURLToPath(new URL("../../schema/", import.meta.url));
const loadSchema = (file: string): object =>
  JSON.parse(readFileSync(schemaDir + file, "utf8")) as object;

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validatorFor = (file: string): ((data: unknown) => boolean) => {
  const v = ajv.compile(loadSchema(file));
  return (data: unknown) => v(data) === true;
};

const segmentOk = validatorFor("segment.schema.json");
const obstacleOk = validatorFor("obstacle.schema.json");
const ballOk = validatorFor("ball.schema.json");
const poolOk = validatorFor("content-pool.schema.json");
const recordingOk = validatorFor("recording.schema.json");

const demoRecording = simulateRound({
  roundId: "schema-demo-0",
  poolId: "demo",
  course: buildDemoCourse(),
  balls: DEMO_BALLS,
  seed: { serverSeed: new Uint8Array(32).map((_, i) => i & 0xff), clientSeed: "pool:demo:2026-06-07", nonce: 0 },
  revealSeed: true,
});

describe("generated schemas accept valid content", () => {
  it("the demo segment validates against segment.schema.json", () => {
    expect(segmentOk(DEMO_SEGMENTS[0])).toBe(true);
  });
  it("the demo obstacle def validates against obstacle.schema.json", () => {
    expect(obstacleOk(DEMO_OBSTACLES[0])).toBe(true);
  });
  it("every demo ball def validates against ball.schema.json", () => {
    for (const b of DEMO_BALL_DEFS) expect(ballOk(b)).toBe(true);
  });
  it("the demo pool validates against content-pool.schema.json", () => {
    expect(poolOk(DEMO_POOL)).toBe(true);
  });
  it("a real simulator Recording validates against recording.schema.json", () => {
    expect(recordingOk(demoRecording)).toBe(true);
  });
});

describe("generated schemas reject invalid content", () => {
  it("rejects a ball whose physicsOverride is not null (ADR-004, encoded in the schema)", () => {
    const bad = { ...structuredClone(DEMO_BALL_DEFS[1]), physicsOverride: { mass: 2 } };
    expect(ballOk(bad)).toBe(false);
  });
  it("rejects an unknown property (schemas are closed: additionalProperties=false)", () => {
    const bad = { ...structuredClone(DEMO_POOL), surprise: true };
    expect(poolOk(bad)).toBe(false);
  });
  it("rejects a recording missing a required block", () => {
    const bad = structuredClone(demoRecording) as Record<string, unknown>;
    delete bad.provablyFair;
    expect(recordingOk(bad)).toBe(false);
  });
});
