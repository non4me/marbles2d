// A library of track segments + a pool the procedural generator (trackgen, spec 07)
// assembles into a course. Like demoContent these are FIXTURES, but designed to
// STACK: every segment is a centre-aligned vertical corridor with one in-port at the
// top and one out-port at the bottom, side walls run the full height, so the compiler
// lays them end-to-end into a continuous channel.
//
// DESIGN GOAL (msgs 2521/2523/2526): a track that is an actual RACE — the leader must
// keep changing the whole way down, not two streams sliding the edges. The excitement
// driver is lead-change frequency (researched: marble-racing leagues / Jelle's runs /
// marblemagic). Because all balls are physically identical (ADR-004), lead changes can
// only come from GEOMETRY + DYNAMIC obstacles that hit everyone equally-but-unpredictably:
//   • pin fields (pachinko/Galton)  — scatter every ball, decorrelate position;
//   • rotor spinners + pendulum curtains — sweep the corridor, reshuffle continuously;
//   • switchback ramps + parallel lanes — full-width crossing → visible overtakes;
//   • a bunching pinch (rubber-band, no cheats) — re-packs the field so no runaway leader;
//   • a late mixer + a narrow finish chute — winner decided at the line (photo finish).
// Fairness/flow are enforced by the probe (every ball can win, bias ≤2.5, flow ≈1.0).

import { publish } from "../content/lifecycle.js";
import type { Collider } from "../schemas/types.js";
import type { ContentPool, ContentRegistry, ObstacleInstance, TrackSegment } from "../content/index.js";
import { DEMO_BALL_DEFS, DEMO_OBSTACLES } from "./demoContent.js";

const T = "2026-06-08T00:00:00Z";
const TWO_PI = 6.283185307179586; // literal (avoids any transcendental import in a fixture)

// ---- shared geometry helpers (segment-LOCAL coords; +Y down) ---------------

const WALL_L = 80;
const WALL_R = 720;
const CTR = 400;

const shelf = (ax: number, ay: number, bx: number, by: number): Collider => ({
  kind: "segment", a: { x: ax, y: ay }, b: { x: bx, y: by }, restitution: 0.4, friction: 0.04,
});
const wall = (h: number, x: number): Collider => ({
  kind: "segment", a: { x, y: 0 }, b: { x, y: h }, restitution: 0.4, friction: 0.06,
});
const vseg = (x: number, y0: number, y1: number): Collider => ({
  kind: "segment", a: { x, y: y0 }, b: { x, y: y1 }, restitution: 0.4, friction: 0.05,
});
const bumper = (x: number, y: number, radius: number): Collider => ({
  kind: "circle", center: { x, y }, radius, restitution: 0.6, friction: 0.02,
});
const sideWalls = (h: number): Collider[] => [wall(h, WALL_L), wall(h, WALL_R)];

// ---- the real mixers -------------------------------------------------------

const PEG_R = 13;
const peg = (x: number, y: number): Collider => bumper(x, y, PEG_R);

/** A staggered field of `^` TEETH (peaked sloped segments): a Galton board made of peaks
 * instead of pins. Every ball that lands on a tooth slides off one slope (left or right) —
 * the apex is a single unstable point, so balls never balance on top the way they rest on
 * a circle's curved apex (the documented "circle-apex standoff" stall). Staggered rows
 * guarantee a ball falling through a gap meets a tooth on the next row → it scatters
 * exactly like a pin field but FLOWS reliably (all faces are slopes). Symmetric ⇒ fair. */
const teeth = (yTop: number, rows: number): Collider[] => {
  const left = WALL_L + 70;   // 150
  const right = WALL_R - 70;  // 650
  const sx = 92;              // tooth spacing (gap between bases ≈ 44 > ball Ø36)
  const sy = 64;              // row spacing
  const half = 24;            // tooth half-width
  const drop = 22;            // slope depth (tuned: this geometry flows 99.9%; steeper wedges balls)
  const cols = Math.floor((right - left) / sx) + 1;
  const out: Collider[] = [];
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (sx / 2); // stagger alternate rows
    const y = yTop + r * sy;
    for (let c = 0; c < cols; c++) {
      const x = left + off + c * sx;
      if (x > WALL_L + 34 && x < WALL_R - 34) {
        out.push(shelf(x, y, x - half, y + drop), shelf(x, y, x + half, y + drop)); // ^ tooth
      }
    }
  }
  return out;
};

/** Alternating near-full-width ramps: the whole field slides to one wall, drops through
 * the gap at the end, slides back the other way — forcing every ball to traverse the
 * width and cross paths (overtaking) instead of edge-riding. Scatter pegs at each drop. */
const switchback = (yTop: number): Collider[] => [
  shelf(WALL_L, yTop + 0, WALL_R - 120, yTop + 120),
  shelf(WALL_R, yTop + 175, WALL_L + 120, yTop + 295),
  shelf(WALL_L, yTop + 350, WALL_R - 120, yTop + 470),
];

/** A converging funnel to a narrow throat (rubber-band BUNCHING: the leader slows into
 * the throat and the pack catches up — fair, pure geometry), with a scatter bumper just
 * below to fan the single-file exit back out. `throat` = half-width of the gap. */
const pinch = (yTop: number, throat: number): Collider[] => [
  shelf(WALL_L, yTop, CTR - throat, yTop + 170),
  shelf(WALL_R, yTop, CTR + throat, yTop + 170),
  bumper(CTR, yTop + 250, 22),
];

// ---- obstacle-instance helpers ---------------------------------------------

const pendulum = (id: string, x: number, y: number, periodMs: number, phase: number): ObstacleInstance => ({
  id, ref: "obs_pendulum_medium", refVersion: 2, position: { x, y }, params: { periodMs, phase },
});

/** A k-arm rotor spinner: k knobs orbiting one pivot, phases evenly spread 2π·j/k.
 * The arms sweep the corridor and bat marbles unpredictably — the main lead-change driver. */
const spinner = (idBase: string, x: number, y: number, arms: number, periodMs: number, phase0 = 0): ObstacleInstance[] =>
  Array.from({ length: arms }, (_, j) => ({
    id: `${idBase}_${j}`, ref: "obs_spinner", refVersion: 1,
    position: { x, y }, params: { periodMs, phase: phase0 + (TWO_PI * j) / arms },
  }));

/** Standard centre-aligned ports for a stackable corridor of height `h`. */
const corridorPorts = (h: number, inW = 200, outW = 200) => ({
  in: [{ id: "in_top", position: { x: CTR, y: 0 }, direction: { x: 0, y: 1 }, velocityEnvelope: { min: 80, max: 1600 }, width: inW }],
  out: [{ id: "out_bottom", position: { x: CTR, y: h }, direction: { x: 0, y: 1 }, velocityEnvelope: { min: 120, max: 1600 }, width: outW, weight: 1.0 }],
});

// ---- segment drafts --------------------------------------------------------

// Start: a wide spawn band, a centre tent + two nudge pegs scramble the slots a little
// before the first real mixer. Out-port is a wide centre channel (not a tight funnel) so
// balls enter the first pin field already spread.
const startDraft: TrackSegment = {
  id: "seg_start_fan", version: 1, status: "draft",
  name: "Start gate", description: "Spawn band + a light scramble.",
  bounds: { width: 800, height: 300 },
  ports: {
    in: [{ id: "in_spawn", position: { x: CTR, y: 0 }, direction: { x: 0, y: 1 }, velocityEnvelope: { min: 0, max: 400 }, width: 600 }],
    out: [{ id: "out_bottom", position: { x: CTR, y: 300 }, direction: { x: 0, y: 1 }, velocityEnvelope: { min: 120, max: 1600 }, width: 200, weight: 1.0 }],
  },
  geometry: {
    staticColliders: [
      ...sideWalls(300),
      shelf(CTR, 150, CTR - 95, 215), shelf(CTR, 150, CTR + 95, 215), // centre tent
      peg(240, 235), peg(560, 235),
    ],
    visualLayers: [{ assetId: "bg_start", z: 0 }],
  },
  obstacles: [],
  tags: { difficulty: 1, chaosLevel: 3, durationEstimateMs: 900, themes: ["intro"], role: "start" },
  createdAt: T,
};

// Middle — pin field: the background pachinko mixer. Dense staggered pegs scatter the
// whole field; corner bumpers kill any edge-ride.
const pinsDraft: TrackSegment = {
  id: "seg_mid_pins", version: 1, status: "draft",
  name: "Pin field", description: "Pachinko/Galton scatter — decorrelates position.",
  bounds: { width: 800, height: 480 },
  ports: corridorPorts(480),
  geometry: {
    staticColliders: [...sideWalls(480), ...teeth(70, 6)],
    visualLayers: [{ assetId: "bg_pins", z: 0 }],
  },
  obstacles: [],
  tags: { difficulty: 3, chaosLevel: 4, durationEstimateMs: 2200, themes: ["classic"], role: "middle" },
  createdAt: T,
};

// Middle — rotor spinner: a 4-arm spinner sweeps the centre; a top pinch feeds balls into
// it and a catch row below re-scatters. The single strongest continuous lead-changer.
const spinnerDraft: TrackSegment = {
  id: "seg_mid_spinner", version: 1, status: "draft",
  name: "Rotor", description: "A 4-arm spinner bats the field; constant reshuffling.",
  bounds: { width: 800, height: 540 },
  ports: corridorPorts(540),
  geometry: {
    staticColliders: [
      ...sideWalls(540),
      shelf(WALL_L, 60, CTR - 90, 140), shelf(WALL_R, 60, CTR + 90, 140), // feed toward the rotor
      ...teeth(430, 1),
    ],
    visualLayers: [{ assetId: "bg_rotor", z: 0 }],
  },
  obstacles: [...spinner("spin", CTR, 300, 4, 1500, 0)],
  tags: { difficulty: 6, chaosLevel: 8, durationEstimateMs: 2600, themes: ["neon", "chaos"], role: "middle" },
  createdAt: T,
};

// Middle — pendulum curtain: three pendulums of different period/phase form a swinging
// curtain across the width; their overlapping arcs deflect everyone, all race long.
const pendulumsDraft: TrackSegment = {
  id: "seg_mid_pendulums", version: 1, status: "draft",
  name: "Pendulum curtain", description: "Three out-of-phase pendulums sweep the width.",
  bounds: { width: 800, height: 540 },
  ports: corridorPorts(540),
  geometry: {
    staticColliders: [...sideWalls(540), ...teeth(400, 2)],
    visualLayers: [{ assetId: "bg_pendulums", z: 0 }],
  },
  obstacles: [
    pendulum("pa", 250, 150, 1700, 0),
    pendulum("pb", 400, 150, 1300, 1.6),
    pendulum("pc", 550, 150, 1900, 3.0),
  ],
  tags: { difficulty: 5, chaosLevel: 7, durationEstimateMs: 2600, themes: ["industrial"], role: "middle" },
  createdAt: T,
};

// Middle — switchback: full-width alternating ramps force the whole field to cross side
// to side, piling and releasing → overtakes you can read.
const switchbackDraft: TrackSegment = {
  id: "seg_mid_switchback", version: 1, status: "draft",
  name: "Switchback", description: "Full-width ramps; the field crosses and overtakes.",
  bounds: { width: 800, height: 560 },
  ports: corridorPorts(560),
  geometry: { staticColliders: [...sideWalls(560), ...switchback(60)], visualLayers: [{ assetId: "bg_switchback", z: 0 }] },
  obstacles: [],
  tags: { difficulty: 4, chaosLevel: 6, durationEstimateMs: 2800, themes: ["industrial"], role: "middle" },
  createdAt: T,
};

// Middle — parallel lanes: a central divider splits the stream into a pin lane (left) and
// a pendulum lane (right) of different pace, then a merge funnel rejoins them → collisions
// and position swaps where they meet (a crossover).
const lanesDraft: TrackSegment = {
  id: "seg_mid_lanes", version: 1, status: "draft",
  name: "Split lanes", description: "Two lanes of different pace, then a merge crossover.",
  bounds: { width: 800, height: 520 },
  ports: corridorPorts(520),
  geometry: {
    staticColliders: [
      ...sideWalls(520),
      shelf(CTR, 60, CTR - 70, 120), shelf(CTR, 60, CTR + 70, 120), // splitter tent
      vseg(CTR, 120, 360), // central divider
      peg(200, 190), peg(260, 250), peg(200, 310), // left lane pins
      shelf(WALL_L, 400, CTR - 50, 470), shelf(WALL_R, 400, CTR + 50, 470), // merge funnel
    ],
    visualLayers: [{ assetId: "bg_lanes", z: 0 }],
  },
  obstacles: [pendulum("lane_pend", 560, 180, 1500, 0)], // right lane pendulum
  tags: { difficulty: 5, chaosLevel: 6, durationEstimateMs: 2400, themes: ["neon"], role: "middle" },
  createdAt: T,
};

// Middle — bunching pinch: a converging throat re-packs the field (rubber-band: the leader
// queues, the pack catches up), then a scatter bumper fans the exit. Caps any runaway lead.
const bunchDraft: TrackSegment = {
  id: "seg_mid_bunch", version: 1, status: "draft",
  name: "Pinch", description: "Bunching throat — re-packs the field so no one runs away.",
  bounds: { width: 800, height: 420 },
  ports: corridorPorts(420),
  geometry: { staticColliders: [...sideWalls(420), ...pinch(60, 55)], visualLayers: [{ assetId: "bg_pinch", z: 0 }] },
  obstacles: [],
  tags: { difficulty: 4, chaosLevel: 5, durationEstimateMs: 2000, themes: ["smooth"], role: "middle" },
  createdAt: T,
};

// Finish: two small late pendulums shuffle the order one last time (so the winner is NOT
// settled early), then a converging funnel into a narrow chute so balls cross the line in
// a tight single file — a photo finish, and the order the player lines them up in.
const finishDraft: TrackSegment = {
  id: "seg_finish_funnel", version: 1, status: "draft",
  name: "Finish chute", description: "A late shuffle, then a narrow chute → photo finish.",
  bounds: { width: 800, height: 440 },
  ports: {
    in: [{ id: "in_top", position: { x: CTR, y: 0 }, direction: { x: 0, y: 1 }, velocityEnvelope: { min: 80, max: 1600 }, width: 200 }],
    out: [{ id: "out_finish", position: { x: CTR, y: 440 }, direction: { x: 0, y: 1 }, velocityEnvelope: { min: 120, max: 1700 }, width: 100, weight: 1.0 }],
  },
  geometry: {
    staticColliders: [
      ...sideWalls(440),
      shelf(WALL_L, 190, CTR - 48, 320), shelf(WALL_R, 190, CTR + 48, 320), // converging funnel
      vseg(CTR - 48, 320, 440), vseg(CTR + 48, 320, 440), // narrow chute → single file
    ],
    visualLayers: [{ assetId: "bg_finish", z: 0 }],
  },
  obstacles: [pendulum("fin_a", 300, 90, 1200, 0), pendulum("fin_b", 500, 90, 1400, 2.0)],
  tags: { difficulty: 3, chaosLevel: 4, durationEstimateMs: 2200, themes: ["finish"], role: "finish" },
  createdAt: T,
};

// ---- published library + pool + registry -----------------------------------

/** The published segment library the generator draws from (frozen). */
export const GENERATED_SEGMENTS: ReadonlyArray<Readonly<TrackSegment>> = [
  startDraft, pinsDraft, spinnerDraft, pendulumsDraft, switchbackDraft, lanesDraft, bunchDraft, finishDraft,
].map((s) => publish(s, T).artifact);

/** A pool whose tracks are procedurally generated (vs. the demo's fixed course). */
export const GENERATED_POOL: ContentPool = {
  id: "cp_generated_2026q2",
  version: 1,
  status: "active",
  name: "Generated pool Q2 2026",
  segments: GENERATED_SEGMENTS.map((s) => ({ id: s.id, minVersion: 1 })),
  balls: DEMO_BALL_DEFS.map((b) => b.id),
  obstaclesAllowList: null,
  trackGenerationConfig: {
    // Long track is the primary way we hit a ~30s race (msg 2542): force many stacked
    // middles. Slight ball slowdown (compile pacing) does the rest.
    minSegments: 14, maxSegments: 18, targetChaosLevel: 6, targetDurationMs: 42000, durationVarianceMs: 8000,
  },
  ballCount: 8,
  activeFrom: T,
  activeTo: null,
  createdAt: T,
};

/** Registry over the generated segments + the demo balls/obstacles they reference. */
export function buildGeneratedRegistry(): ContentRegistry {
  const segs = new Map(GENERATED_SEGMENTS.map((s) => [s.id, s]));
  const balls = new Map(DEMO_BALL_DEFS.map((b) => [b.id, b]));
  const obstacles = new Map(DEMO_OBSTACLES.map((o) => [o.id, o]));
  return {
    segment: (id) => segs.get(id),
    ball: (id) => balls.get(id),
    obstacle: (id) => obstacles.get(id),
  };
}
