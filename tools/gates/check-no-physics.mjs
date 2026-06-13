#!/usr/bin/env node
// M3 bundle gate: the standalone player must NEVER ship the simulator. The player
// imports only @marbles-race/core/replay (physics-free); this scans the built
// bundle for simulator/track/RNG symbols and a generous size ceiling, so a stray
// `import { simulateRound } from "@marbles-race/core"` that slips past
// dependency-cruiser still fails the build. Run after `vite build`.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const distDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "player", "dist", "assets");

// Symbols that only exist in the deterministic SIMULATOR — they must be tree-shaken
// out of a replay-only player. (Crypto like sha256/verifyCommit is allowed.)
const FORBIDDEN = [
  "simulateRound", "collideBallBall", "collideSegment", "collideArc",
  "collideCircleStatic", "buildDemoCourse", "Xoshiro256", "stepSubstep",
  "bobPosition", "pendulumSineV1", "trackgen",
];
const MAX_TOTAL_JS_KB = 1200; // generous ceiling; pixi splits into chunks, our code is tiny

const jsFiles = readdirSync(distDir).filter((f) => f.endsWith(".js"));
if (jsFiles.length === 0) {
  console.error("✗ no built JS found — run `vite build` in apps/player first.");
  process.exit(1);
}

let totalBytes = 0;
const violations = [];
for (const f of jsFiles) {
  const path = join(distDir, f);
  totalBytes += statSync(path).size;
  const src = readFileSync(path, "utf8");
  for (const sym of FORBIDDEN) {
    if (src.includes(sym)) violations.push(`${f}: contains forbidden symbol "${sym}"`);
  }
}

const totalKb = Math.round(totalBytes / 1024);
let ok = true;
if (violations.length) {
  ok = false;
  console.error("✗ player bundle leaked simulator symbols (it must be replay-only):");
  for (const v of violations) console.error("   " + v);
}
if (totalKb > MAX_TOTAL_JS_KB) {
  ok = false;
  console.error(`✗ player JS is ${totalKb} KB > ${MAX_TOTAL_JS_KB} KB ceiling.`);
}
if (!ok) process.exit(1);
console.log(`✓ player bundle is physics-free (${jsFiles.length} chunks, ${totalKb} KB total JS).`);
