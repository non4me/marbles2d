#!/usr/bin/env tsx
// marbles-verify — verify a replay bundle from the command line.
//   marbles-verify <bundle.json>        (a {course, recording} bundle, e.g. from `pnpm sim`)
// Exit code 0 if the round reproduces, 1 otherwise — so it gates in CI / scripts.

import { readFileSync } from "node:fs";
import { verifyBundle, type ReplayBundle } from "./verify.js";

function main(): void {
  const path = process.argv[2];
  if (!path) {
    process.stderr.write("usage: marbles-verify <bundle.json>\n");
    process.exit(2);
  }
  const bundle = JSON.parse(readFileSync(path, "utf8")) as ReplayBundle;
  const result = verifyBundle(bundle);
  for (const c of result.checks) {
    process.stdout.write(`  ${c.ok ? "✓" : "✗"} ${c.name}${c.detail ? `  (${c.detail})` : ""}\n`);
  }
  process.stdout.write(`${result.ok ? "PASS" : "FAIL"} — ${bundle.recording.roundId}\n`);
  process.exit(result.ok ? 0 : 1);
}

main();
