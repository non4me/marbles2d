// Demo content set (the admin is M9, so MVP content lives as fixtures — decision
// D2). A small but COMPLETE, spec-faithful slice: one obstacle definition, a few
// ball definitions, a track segment, and a content pool that ties them together —
// enough to exercise the content model, the lifecycle (publish/freeze), and every
// validator (structural + referential). Timestamps are fixed strings (core never
// reads the clock).

import { publish } from "../content/lifecycle.js";
import type {
  BallDef,
  ContentPool,
  ContentRegistry,
  ObstacleDef,
  TrackSegment,
} from "../content/index.js";

const T = "2026-06-07T00:00:00Z";

// ---- obstacle definition ---------------------------------------------------

const pendulumDraft: ObstacleDef = {
  id: "obs_pendulum_medium",
  version: 2,
  status: "draft",
  type: "pendulum",
  name: "Medium pendulum",
  description: "Kinematic sine-driven pendulum.",
  physics: { kind: "kinematic_arc", armLength: 150, bobRadius: 25, amplitudeRad: 1.2, restitution: 0.8 },
  parametersSchema: {
    periodMs: { type: "number", min: 800, max: 4000, default: 1800, description: "Oscillation period" },
    phase: { type: "number", min: 0, max: 6.283, default: 0, description: "Initial phase (rad)" },
  },
  stateFn: "pendulum_sine_v1",
  tags: { category: "dynamic", interactionType: "deflect", difficulty: 4 },
  createdAt: T,
};

// A rotor "spinner" knob: a kinematic circle orbiting its pivot at constant angular
// speed (stateFn rotor_linear_v1). The engine kind is the same positioned-circle as a
// pendulum (hence type "pendulum"), but the linear angle makes it spin a full circle
// instead of swinging. A k-arm spinner = k instances at one pivot, phases 2π·j/k —
// the arms sweep the corridor and bat marbles unpredictably (but identically for all),
// the main driver of continuous lead changes. Same fairness/determinism as the pendulum.
const spinnerDraft: ObstacleDef = {
  id: "obs_spinner",
  version: 1,
  status: "draft",
  type: "pendulum",
  name: "Rotor spinner",
  description: "Kinematic rotor knob; place k at one pivot (phases 2π·j/k) for a k-arm spinner.",
  physics: { kind: "kinematic_rotor", armLength: 96, bobRadius: 24, amplitudeRad: 0, restitution: 0.72 },
  parametersSchema: {
    periodMs: { type: "number", min: 600, max: 4000, default: 1600, description: "Rotation period" },
    phase: { type: "number", min: 0, max: 6.2832, default: 0, description: "Arm phase offset (rad)" },
  },
  stateFn: "rotor_linear_v1",
  tags: { category: "dynamic", interactionType: "deflect", difficulty: 6 },
  createdAt: T,
};

// ---- ball definitions ------------------------------------------------------

const classicBall = (id: string, name: string, tint: string): BallDef => ({
  id, version: 1, status: "draft", name,
  layers: [
    { type: "base", shape: "sphere_v1", tint: "#ffffff" },
    { type: "pattern", assetId: "solid_fill", tint },
    { type: "shine", assetId: "highlight_topleft", opacity: 0.6 },
  ],
  trail: { particleAssetId: "spark_default", tint, density: 1.0 },
  physicsOverride: null,
  metadata: { license: "original", tags: ["classic"] },
  createdAt: T,
});

const polandBall: BallDef = {
  id: "ball_poland_2026", version: 1, status: "draft", name: "Poland",
  displayNameLocalized: { pl: "Polska", hr: "Poljska", en: "Poland", ru: "Польша" },
  collection: "national_2026",
  layers: [
    { type: "base", shape: "sphere_v1", tint: "#ffffff" },
    { type: "stripe", assetId: "stripe_horizontal_bottom", tint: "#dc143c" },
    { type: "shine", assetId: "highlight_topleft", opacity: 0.6 },
  ],
  trail: { particleAssetId: "spark_default", tint: "#dc143c", density: 1.0 },
  physicsOverride: null,
  metadata: { license: "original", releaseEvent: "national_collection_q2_2026", tags: ["national", "europe"] },
  createdAt: T,
};

const ballDrafts: BallDef[] = [
  polandBall,
  classicBall("ball_red_classic", "Red", "#ff5a5a"),
  classicBall("ball_blue_classic", "Blue", "#5a9bff"),
  classicBall("ball_green_classic", "Green", "#57e08a"),
  classicBall("ball_yellow_classic", "Yellow", "#ffd23f"),
  classicBall("ball_purple_classic", "Purple", "#b388ff"),
  classicBall("ball_orange_classic", "Orange", "#ff9f40"),
  classicBall("ball_black_classic", "Black", "#2b2b2b"),
];

// ---- track segment ---------------------------------------------------------

const segmentDraft: TrackSegment = {
  id: "seg_zigzag_chaos_002",
  version: 3,
  status: "draft",
  name: "Zigzag with central pendulum",
  description: "Medium-chaos segment, two balanced outputs and a pendulum.",
  bounds: { width: 800, height: 600 },
  ports: {
    in: [{ id: "in_top", position: { x: 400, y: 0 }, direction: { x: 0, y: 1 }, velocityEnvelope: { min: 100, max: 600 }, width: 120 }],
    out: [
      { id: "out_left", position: { x: 50, y: 600 }, direction: { x: 0, y: 1 }, velocityEnvelope: { min: 200, max: 800 }, width: 100, weight: 0.5 },
      { id: "out_right", position: { x: 750, y: 600 }, direction: { x: 0, y: 1 }, velocityEnvelope: { min: 200, max: 800 }, width: 100, weight: 0.5 },
    ],
  },
  geometry: {
    staticColliders: [
      { kind: "segment", a: { x: 0, y: 100 }, b: { x: 350, y: 300 }, restitution: 0.7, friction: 0.05 },
      { kind: "segment", a: { x: 800, y: 100 }, b: { x: 450, y: 300 }, restitution: 0.7, friction: 0.05 },
      { kind: "arc", center: { x: 400, y: 420 }, radius: 80, startAngle: 0, endAngle: 3.14159, restitution: 0.6, friction: 0.03 },
    ],
    visualLayers: [{ assetId: "bg_zigzag_002", z: 0 }, { assetId: "decals_zigzag_002", z: 2 }],
  },
  obstacles: [
    { id: "pendulum_1", ref: "obs_pendulum_medium", refVersion: 2, position: { x: 400, y: 200 }, params: { periodMs: 1800, phase: 0 } },
  ],
  tags: { difficulty: 3, chaosLevel: 7, durationEstimateMs: 3500, themes: ["industrial", "neon"] },
  validation: {
    lastRunAt: T, simulations: 5000, completionRate: 1.0,
    outDistribution: { out_left: 0.501, out_right: 0.499 },
    durationP50Ms: 3420, durationP95Ms: 4100, passed: true,
    passedChecks: ["all_balls_complete", "out_distribution_balanced", "duration_within_estimate"], failedChecks: [],
  },
  createdAt: T,
};

// ---- published set + pool + registry ---------------------------------------

/** The published demo content (frozen). */
export const DEMO_OBSTACLES: ReadonlyArray<Readonly<ObstacleDef>> = [
  publish(pendulumDraft, T).artifact,
  publish(spinnerDraft, T).artifact,
];
export const DEMO_BALL_DEFS: ReadonlyArray<Readonly<BallDef>> = ballDrafts.map((b) => publish(b, T).artifact);
export const DEMO_SEGMENTS: ReadonlyArray<Readonly<TrackSegment>> = [publish(segmentDraft, T).artifact];

export const DEMO_POOL: ContentPool = {
  id: "cp_demo_2026q2",
  version: 1,
  status: "active",
  name: "Demo pool Q2 2026",
  segments: [{ id: "seg_zigzag_chaos_002", minVersion: 3 }],
  balls: DEMO_BALL_DEFS.map((b) => b.id),
  obstaclesAllowList: null,
  trackGenerationConfig: { minSegments: 6, maxSegments: 10, targetChaosLevel: 5, targetDurationMs: 30000, durationVarianceMs: 5000 },
  ballCount: 8,
  activeFrom: T,
  activeTo: null,
  createdAt: T,
};

/** An in-memory registry over the demo content (latest published version per id). */
export function buildDemoRegistry(): ContentRegistry {
  const byId = <T extends { id: string }>(xs: ReadonlyArray<T>): Map<string, T> => new Map(xs.map((x) => [x.id, x]));
  const segments = byId(DEMO_SEGMENTS);
  const balls = byId(DEMO_BALL_DEFS);
  const obstacles = byId(DEMO_OBSTACLES);
  return {
    segment: (id) => segments.get(id),
    ball: (id) => balls.get(id),
    obstacle: (id) => obstacles.get(id),
  };
}
