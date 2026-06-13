// Re-freeze the demo golden vector after an INTENTIONAL engine version bump (adding the
// rotor stateFn bumped SIMULATOR_VERSION 1.0.0→1.1.0). The demo course still uses only
// pendulum_sine_v1, so its simulation (result/counts/course-hash) is unchanged — only
// coreVersion and the coreVersion-dependent recordingHash move. This is exactly the
// "regenerate the vector + bump coreVersion in the same commit" workflow the gate documents.
import { readFileSync, writeFileSync } from "node:fs";
import {
  simulateRound, recordingHash, courseHash, buildDemoCourse, DEMO_BALLS, fromHex, SIMULATOR_VERSION,
} from "../packages/core/src/index.js";

const path = "packages/test-vectors/src/vectors/marbles2d-demo-v1.json";
const g = JSON.parse(readFileSync(path, "utf8")) as { seed: { serverSeedHex: string; clientSeed: string; nonce: number }; course: { hash: string }; result: unknown };
const course = buildDemoCourse();
const rec = simulateRound({
  roundId: "golden-demo-0", poolId: "marbles2d-demo", course, balls: DEMO_BALLS,
  seed: { serverSeed: fromHex(g.seed.serverSeedHex), clientSeed: g.seed.clientSeed, nonce: g.seed.nonce },
  revealSeed: true,
});
const updated = {
  coreVersion: SIMULATOR_VERSION,
  seed: g.seed,
  course: { id: course.id, version: course.version, hash: courseHash(course) },
  result: rec.result,
  counts: { frames: rec.frames.length, events: rec.events.length },
  recordingHash: recordingHash(rec),
};
writeFileSync(path, JSON.stringify(updated, null, 2) + "\n");
console.log("regenerated", updated.coreVersion, "hash", updated.recordingHash);
console.log("course-hash unchanged:", updated.course.hash === g.course.hash);
console.log("result unchanged:", JSON.stringify(updated.result) === JSON.stringify(g.result));
