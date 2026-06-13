// Deterministic track generator (spec 07 §"Алгоритм"). Given a 32-byte seed and a
// content pool, it picks a start segment, stitches compatible middle segments onto
// the open tail port until the duration estimate reaches the pool target (within
// the min/max segment bounds), appends a finish segment, and compiles the result
// to a runnable course. Same seed + same pool ⇒ same track.
//
// Seed domain-separation: callers derive the trackgen seed from the round's
// composite seed via `deriveTrackgenSeed`, so the track-gen PRNG stream is
// independent of the spawn-jitter stream inside simulateRound (§5.1 "track-gen →
// ball spawns" as two domain-separated streams, not one shared instance — changing
// course geometry never shifts the spawn draws, and vice-versa).

import { Xoshiro256ss } from "../rng/xoshiro256.js";
import { sha256 } from "../crypto/sha256.js";
import { compositeSeed } from "../crypto/seed.js";
import { concat, utf8 } from "../crypto/bytes.js";
import type { CourseDesc } from "../schemas/types.js";
import type { ContentPool, SegmentPort, SegmentRole, TrackSegment } from "../content/types.js";
import type { ContentRegistry } from "../content/validate.js";
import { DEFAULT_COMPATIBILITY, isCompatible, type CompatibilityConfig } from "./ports.js";
import {
  DEFAULT_SCORING,
  pickRandom,
  pickWeighted,
  scoreCandidate,
  type AssemblyView,
  type Candidate,
  type ScoringConfig,
  type Scored,
} from "./score.js";
import { compileTrack, type CompileOptions, type PlacedSegment } from "./compile.js";

const TRACKGEN_DOMAIN = utf8("marbles2d/trackgen/v1");

/**
 * Derive the trackgen seed from the round's provably-fair inputs, domain-separated
 * from the simulation PRNG: sha256("marbles2d/trackgen/v1" ‖ composite_seed). The
 * verifier can reproduce a generated track from the same public inputs + revealed seed.
 */
export function deriveTrackgenSeed(serverSeed: Uint8Array, clientSeed: string, nonce: number): Uint8Array {
  const composite = compositeSeed({ serverSeed, clientSeed, nonce });
  return sha256(concat(TRACKGEN_DOMAIN, composite));
}

export interface GenerateParams {
  /** 32-byte trackgen seed (see deriveTrackgenSeed). */
  seed: Uint8Array;
  pool: ContentPool;
  registry: ContentRegistry;
  compatibility?: CompatibilityConfig;
  scoring?: ScoringConfig;
  compile?: CompileOptions;
}

export interface GeneratedTrack {
  course: CourseDesc;
  placed: PlacedSegment[];
  /** Segment ids in assembly order (start … middles … finish). */
  segmentIds: string[];
}

const roleOf = (s: TrackSegment): SegmentRole => s.tags.role ?? "middle";
/** A segment's primary out-port (MVP linear assembly uses the first out-port). */
const outPortOf = (s: TrackSegment): SegmentPort => {
  const out = s.ports.out[0];
  if (!out) throw new Error(`trackgen: segment "${s.id}" has no out-port`);
  return out;
};

/** Published segments the pool references, each at ≥ its required version. */
function resolveSegments(pool: ContentPool, registry: ContentRegistry): TrackSegment[] {
  const out: TrackSegment[] = [];
  for (const ref of pool.segments) {
    const seg = registry.segment(ref.id);
    if (seg && seg.status === "published" && seg.version >= ref.minVersion) out.push(seg);
  }
  return out;
}

function assemblyView(chosen: TrackSegment[], lookbackN: number, chaosSum: number): AssemblyView {
  const recent = chosen.slice(-lookbackN);
  const recentThemes = new Set<string>();
  for (const s of recent) for (const t of s.tags.themes) recentThemes.add(t);
  return { recentIds: recent.map((s) => s.id), recentThemes, chaosSum, segmentCount: chosen.length };
}

/** Generate one track deterministically from the seed. */
export function generateTrack(p: GenerateParams): GeneratedTrack {
  const rng = new Xoshiro256ss(p.seed);
  const segs = resolveSegments(p.pool, p.registry);
  const starts = segs.filter((s) => roleOf(s) === "start");
  const middles = segs.filter((s) => roleOf(s) === "middle");
  const finishes = segs.filter((s) => roleOf(s) === "finish");
  if (starts.length === 0) throw new Error(`trackgen: pool "${p.pool.id}" has no start segment`);
  if (finishes.length === 0) throw new Error(`trackgen: pool "${p.pool.id}" has no finish segment`);
  if (middles.length === 0) throw new Error(`trackgen: pool "${p.pool.id}" has no middle segments`);

  const cfg = p.pool.trackGenerationConfig;
  const compat = p.compatibility ?? DEFAULT_COMPATIBILITY;
  const scoring = p.scoring ?? DEFAULT_SCORING;

  const chosen: TrackSegment[] = [pickRandom(rng, starts)];
  let estDuration = chosen[0]!.tags.durationEstimateMs;
  let chaosSum = chosen[0]!.tags.chaosLevel;

  // Extend with middles. `total` counts the eventual finish segment so the final
  // track honours [minSegments, maxSegments] inclusive of start + finish.
  for (;;) {
    const total = chosen.length + 1; // + the finish we will append
    if (total >= cfg.maxSegments) break;
    const haveDuration = estDuration >= cfg.targetDurationMs - cfg.durationVarianceMs;
    if (haveDuration && total >= cfg.minSegments) break;

    const tailOut = outPortOf(chosen[chosen.length - 1]!);
    const candidates: Candidate[] = [];
    for (const seg of middles) {
      for (const inPort of seg.ports.in) {
        if (isCompatible(tailOut, inPort, compat)) candidates.push({ seg, inPort });
      }
    }
    if (candidates.length === 0) {
      if (total >= cfg.minSegments) break; // enough already; just finish here
      throw new Error(`trackgen: no compatible middle segment for tail of "${chosen[chosen.length - 1]!.id}"`);
    }

    const view = assemblyView(chosen, scoring.lookbackN, chaosSum);
    const scored: Scored[] = candidates.map((c) => ({ ...c, score: scoreCandidate(c, view, cfg.targetChaosLevel, rng, scoring) }));
    const pick = pickWeighted(rng, scored);
    chosen.push(pick.seg);
    estDuration += pick.seg.tags.durationEstimateMs;
    chaosSum += pick.seg.tags.chaosLevel;
  }

  chosen.push(pickRandom(rng, finishes));

  // Stack vertically: each segment sits directly below the previous one.
  const placed: PlacedSegment[] = [];
  let y = 0;
  for (const segment of chosen) {
    placed.push({ segment, offsetY: y });
    y += segment.bounds.height;
  }

  return { course: compileTrack(placed, p.pool, p.registry, p.compile), placed, segmentIds: chosen.map((s) => s.id) };
}
