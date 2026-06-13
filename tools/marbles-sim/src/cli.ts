#!/usr/bin/env tsx
// marbles-sim — run one deterministic round and emit a self-contained REPLAY
// BUNDLE: the full course geometry + the Recording. The standalone player draws
// the geometry and animates the recording's frames; it never simulates, so the
// bundle is everything it needs. Server-side tool → may import the full core.
//
//   pnpm sim                          # demo course, nonce 0, → stdout
//   pnpm sim --nonce 7 --out race.json
//   pnpm sim --client-seed pool:x:2026-06-07 --server-seed 00ff..  --no-reveal

import { writeFileSync } from "node:fs";
import {
  simulateRound,
  recordingHash,
  assessFairness,
  buildOddsBook,
  buildDemoCourse,
  DEMO_BALLS,
  fromHex,
  type Recording,
  type CourseDesc,
} from "@marbles-race/core";

interface Args {
  nonce: number;
  serverSeedHex: string;
  clientSeed: string;
  out: string | null;
  reveal: boolean;
  biasRuns: number | null;
  oddsRuns: number | null;
}

function parseArgs(argv: string[]): Args {
  // Frozen demo default seed (matches the golden vector's byte pattern 0x00..0x1f).
  const a: Args = {
    nonce: 0,
    serverSeedHex: "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
    clientSeed: "pool:demo:2026-06-07",
    out: null,
    reveal: true,
    biasRuns: null,
    oddsRuns: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`missing value for ${k}`);
      return v;
    };
    if (k === "--nonce") a.nonce = Number(next());
    else if (k === "--server-seed") a.serverSeedHex = next();
    else if (k === "--client-seed") a.clientSeed = next();
    else if (k === "--out" || k === "-o") a.out = next();
    else if (k === "--no-reveal") a.reveal = false;
    else if (k === "--bias") a.biasRuns = Number(next());
    else if (k === "--odds") a.oddsRuns = Number(next());
    else if (k === "--help" || k === "-h") {
      process.stdout.write(
        "usage: marbles-sim [--nonce N] [--server-seed HEX] [--client-seed S] [--out FILE] [--no-reveal]\n" +
        "       marbles-sim --bias RUNS    # fairness/EV-bias probe over the demo course\n" +
        "       marbles-sim --odds RUNS    # Monte-Carlo market odds (winner) at the default RTP\n",
      );
      process.exit(0);
    } else throw new Error(`unknown arg: ${k}`);
  }
  return a;
}

/** `--odds RUNS`: Monte-Carlo the demo course and print the winner market at the default RTP. */
function runOdds(args: Args): void {
  const book = buildOddsBook({
    course: buildDemoCourse(),
    balls: DEMO_BALLS,
    serverSeed: fromHex(args.serverSeedHex),
    clientSeed: args.clientSeed,
    runs: args.oddsRuns!,
  });
  process.stdout.write(`winner market — demo course, ${book.counts.runs} MC runs, RTP 96%\n`);
  for (const m of book.winner) {
    process.stdout.write(
      `  ball ${m.ballId}: P=${(m.probability * 100).toFixed(1).padStart(5)}%  pays ${m.multiplier.toFixed(2)}×  (EV ${(m.ev * 100).toFixed(1)}%)\n`,
    );
  }
}

/** `--bias RUNS`: run the fairness probe over the demo course and print a report. */
function runBiasProbe(args: Args): void {
  const verdict = assessFairness({
    course: buildDemoCourse(),
    balls: DEMO_BALLS,
    serverSeed: fromHex(args.serverSeedHex),
    clientSeed: args.clientSeed,
    runs: args.biasRuns!,
  });
  const r = verdict.report;
  const bar = (share: number): string => "█".repeat(Math.round(share * 60));
  const lines = [
    `fairness probe — demo course, ${r.runs} rounds, ${r.ballCount} balls`,
    `  ideal share per ball: ${(r.idealShare * 100).toFixed(1)}%`,
    ...r.winShare.map((s, id) => `  ball ${id}: ${(s * 100).toFixed(1).padStart(5)}%  ${bar(s)}`),
    `  biasIndex (luckiest ÷ fair): ${r.biasIndex.toFixed(2)}×   χ²=${r.chiSquare.toFixed(1)}`,
    `  flow (clean finishes): ${(r.flowRate * 100).toFixed(1)}%   avg ${(r.avgDurationMs / 1000).toFixed(1)}s   max ${(r.maxDurationMs / 1000).toFixed(1)}s`,
    `  verdict: ${verdict.ok ? "PASS" : "FAIL"}${verdict.ok ? "" : " — " + verdict.reasons.join("; ")}`,
  ];
  process.stdout.write(lines.join("\n") + "\n");
  process.exit(verdict.ok ? 0 : 1);
}

interface ReplayBundle {
  schema: "marbles2d/replay-bundle/v1";
  course: CourseDesc;
  recording: Recording;
  derived: { winner: number; durationMs: number; recordingHash: string };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (args.biasRuns !== null) {
    runBiasProbe(args);
    return;
  }
  if (args.oddsRuns !== null) {
    runOdds(args);
    return;
  }
  const course = buildDemoCourse();
  const recording = simulateRound({
    roundId: `sim-${args.clientSeed}-${args.nonce}`,
    poolId: "demo",
    course,
    balls: DEMO_BALLS,
    seed: { serverSeed: fromHex(args.serverSeedHex), clientSeed: args.clientSeed, nonce: args.nonce },
    revealSeed: args.reveal,
  });
  const durationMs = recording.result.finishTimesMs[recording.result.finishTimesMs.length - 1] ?? 0;
  const bundle: ReplayBundle = {
    schema: "marbles2d/replay-bundle/v1",
    course,
    recording,
    derived: { winner: recording.result.order[0]!, durationMs, recordingHash: recordingHash(recording) },
  };
  const json = JSON.stringify(bundle);
  if (args.out) {
    writeFileSync(args.out, json);
    process.stderr.write(`wrote ${json.length} bytes → ${args.out}  (winner: ball ${bundle.derived.winner}, ${(durationMs / 1000).toFixed(1)}s)\n`);
  } else {
    process.stdout.write(json + "\n");
  }
}

main();
