// Generated-track probe. Mirrors production: each round derives its OWN track from the
// round seed, then simulates the field. Reports the things that decide whether the track
// is a good betting race:
//   • flow      — every ball finishes naturally (no stall/forceFinish);
//   • bias      — slot win distribution (must be near-uniform; every slot can win);
//   • leadΔ     — lead changes per race (frontmost-ball transitions) — the EXCITEMENT metric;
//   • duration  — mean/max race length.
// Run:  pnpm exec tsx tools/track-probe.ts [runs]
import {
  generateTrack, deriveTrackgenSeed, simulateRound, DEFAULT_CONSTANTS,
  GENERATED_POOL, buildGeneratedRegistry, DEMO_BALL_DEFS,
  type BallSpawnInfo,
} from "../packages/core/src/index.js";

const N = Number(process.argv[2] ?? 200);
const SEED_FILLS = (process.argv[3] ?? "7").split(",").map(Number); // sweep multiple server seeds to surface rare stalls
const registry = buildGeneratedRegistry();
const pool = GENERATED_POOL;
const balls: BallSpawnInfo[] = DEMO_BALL_DEFS.slice(0, pool.ballCount).map((b, i) => ({ id: i, ballDef: b.id }));
const n = balls.length;
const clientSeed = `pool:${pool.id}:2026-06-08`;
const cap = DEFAULT_CONSTANTS.maxRaceMs;

const wins = new Array<number>(n).fill(0);
let flowOk = 0, totalDur = 0, maxDur = 0, totalLead = 0, minLead = Infinity, maxLead = 0, totalSegs = 0;
const samples: string[] = [];
const stallSeg = new Map<string, number>(); // which segment do stalled balls end in?
let totalRaces = 0;

for (const fill of SEED_FILLS) {
 const serverSeed = new Uint8Array(32).fill(fill);
 for (let k = 0; k < N; k++) {
  totalRaces++;
  const gt = generateTrack({ seed: deriveTrackgenSeed(serverSeed, clientSeed, k), pool, registry });
  const rec = simulateRound({
    roundId: `probe-${k}`, poolId: pool.id, course: gt.course, balls,
    seed: { serverSeed, clientSeed, nonce: k }, constants: DEFAULT_CONSTANTS,
  });
  const ft = rec.result.finishTimesMs;
  wins[rec.result.order[0]!]++;
  let maxFt = 0; for (const t of ft) if (t > maxFt) maxFt = t;
  const stalled = maxFt >= cap - 1;
  if (!stalled) flowOk++;
  else {
    // map each stalled ball's final y to the segment it ended in
    const last = rec.frames[rec.frames.length - 1]!;
    const order = rec.result.order, times = rec.result.finishTimesMs;
    for (let p = 0; p < order.length; p++) {
      if (times[p]! < cap - 1) continue;
      const id = order[p]!;
      const y = last.balls[id]!.y;
      const seg = gt.placed.find((pl) => y >= pl.offsetY && y < pl.offsetY + pl.segment.bounds.height) ?? gt.placed[gt.placed.length - 1]!;
      stallSeg.set(seg.segment.id, (stallSeg.get(seg.segment.id) ?? 0) + 1);
    }
  }
  const dur = ft[ft.length - 1] ?? 0; totalDur += dur; if (dur > maxDur) maxDur = dur;
  totalSegs += gt.segmentIds.length;

  // lead changes: frontmost (max-y) ball per snapshot frame; count identity transitions.
  let lead = 0, prev = -1;
  for (const f of rec.frames) {
    let by = -Infinity, bid = -1;
    for (const fb of f.balls) if (fb.y > by) { by = fb.y; bid = fb.id; }
    if (prev !== -1 && bid !== prev) lead++;
    prev = bid;
  }
  totalLead += lead; if (lead < minLead) minLead = lead; if (lead > maxLead) maxLead = lead;
  if (totalRaces <= 6) samples.push(`  #${k} segs=${gt.segmentIds.length} leadΔ=${lead} dur=${(dur / 1000).toFixed(1)}s order=[${rec.result.order.join(",")}]`);
 }
}

const ideal = 1 / n;
const share = wins.map((w) => w / totalRaces);
const maxShare = Math.max(...share), minShare = Math.min(...share);
const biasIndex = maxShare / ideal;
const everyWins = wins.every((w) => w > 0);
const flow = flowOk / totalRaces;

console.log(`\n=== generated-track probe (${totalRaces} rounds = ${SEED_FILLS.length}×${N}, ${n} balls) ===`);
console.log(`flow         ${(flow * 100).toFixed(2)}%   (every ball finishes naturally)`);
console.log(`every-wins   ${everyWins ? "YES" : "NO"}   wins=[${wins.join(",")}]`);
console.log(`bias         ${biasIndex.toFixed(2)}×   (luckiest slot ${(maxShare * 100).toFixed(1)}%, starved ${(minShare * 100).toFixed(1)}%, fair ${(ideal * 100).toFixed(1)}%)`);
console.log(`lead changes avg ${(totalLead / totalRaces).toFixed(1)}  (min ${minLead}, max ${maxLead}) per race`);
console.log(`duration     avg ${(totalDur / totalRaces / 1000).toFixed(1)}s  max ${(maxDur / 1000).toFixed(1)}s`);
console.log(`segments     avg ${(totalSegs / totalRaces).toFixed(1)} per track`);
console.log(`verdict      flow${flow >= 0.999 ? "✓" : "✗"} bias${biasIndex <= 2.5 ? "✓" : "✗"} everyWins${everyWins ? "✓" : "✗"}`);
const stalls = [...stallSeg.entries()].sort((a, b) => b[1] - a[1]);
if (stalls.length) console.log(`stalls by segment: ${stalls.map(([s, c]) => `${s}=${c}`).join("  ")}`);
console.log(`samples:\n${samples.join("\n")}\n`);
