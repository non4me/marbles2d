// Core data types shared by the simulator, recorder, player and verifier. These
// hand-written TS types are the single source of truth; JSON Schemas are
// generated from them in M4. Coordinates are in a +Y-down world (gravity pulls
// toward +Y), matching the 2D screen convention the PixiJS player renders.

/** Plain serializable 2-vector (distinct from the math Vec2 helper namespace). */
export interface Vec2Lit {
  x: number;
  y: number;
}

// ---- Static colliders -------------------------------------------------------

export interface SegmentCollider {
  kind: "segment";
  a: Vec2Lit;
  b: Vec2Lit;
  restitution: number;
  friction: number;
}
export interface ArcCollider {
  kind: "arc";
  center: Vec2Lit;
  radius: number;
  /** Arc span in radians, measured from +X toward +Y (atan2 convention). */
  startAngle: number;
  endAngle: number;
  restitution: number;
  friction: number;
}
export interface CircleCollider {
  kind: "circle";
  center: Vec2Lit;
  radius: number;
  restitution: number;
  friction: number;
}
export type Collider = SegmentCollider | ArcCollider | CircleCollider;

// ---- Dynamic obstacles ------------------------------------------------------

/** Registered deterministic state functions (enum lives in obstacles/registry). */
export type StateFnId = "pendulum_sine_v1" | "rotor_linear_v1";

/**
 * A pendulum: a kinematic circular bob swinging about a pivot. Its position is a
 * pure deterministic function of time via `stateFn` — no randomness after spawn.
 */
export interface PendulumObstacle {
  id: string;
  kind: "pendulum";
  stateFn: StateFnId;
  pivot: Vec2Lit;
  armLength: number;
  bobRadius: number;
  restitution: number;
  /** periodMs, phase (rad), amplitudeRad — validated against the stateFn. */
  params: { periodMs: number; phase: number; amplitudeRad: number };
}
export type Obstacle = PendulumObstacle;

// ---- Course (a runnable track) ---------------------------------------------

export interface CourseDesc {
  id: string;
  version: number;
  bounds: { width: number; height: number };
  gravity: Vec2Lit;
  /** Start slots, in ball-id order (spawn[i] is ball i's nominal start). */
  spawns: Vec2Lit[];
  ballRadius: number;
  colliders: Collider[];
  obstacles: Obstacle[];
  /** A ball is finished once its center crosses below this Y (downward). */
  finishY: number;
  /** RNG spawn jitter envelope (seed-derived start variation) — see §5.4. */
  spawn: { xJitter: number; vxJitter: number; vy0: number };
  /**
   * Optional pacing knobs (project-1 lesson R16). DEFAULT-OFF: when absent the
   * physics is the plain spec model and a zeroed course stays byte-identical.
   * - maxSpeed: terminal-velocity cap (prevents a lucky leader running away).
   * - minDownSpeed: floor on the downward velocity component, so a marble never
   *   stalls on a shallow surface or wedges in a pocket (keeps races flowing and
   *   finite, and is what makes "drama" controllable). A future refinement makes
   *   this slope-proportional + along-tangent; the simple floor is enough for the
   *   fixed-geometry demo.
   */
  pacing?: { maxSpeed: number; minDownSpeed: number };
}

// ---- Physics constants (stamped into every Recording) ----------------------

export interface PhysicsConstants {
  tickHz: number; // 120
  substeps: number; // 4
  dragK: number; // linear drag coefficient
  ballBallRestitution: number;
  snapshotHz: number; // 30
  maxRaceMs: number; // forceFinish safety bound
}

// ---- Recording --------------------------------------------------------------

export interface BallSpawnInfo {
  id: number;
  ballDef: string;
}
export interface FrameBall {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
}
export interface Frame {
  /** ms from race start (snapshot grid). */
  t: number;
  balls: FrameBall[];
}
export type RecordingEvent =
  | { t: number; type: "collision_ball_ball"; ballIds: [number, number] }
  | { t: number; type: "obstacle_hit"; ballId: number; obstacleId: string }
  | { t: number; type: "ball_finished"; ballId: number; place: number };

export interface RaceResult {
  /** Ball ids from 1st place to last. */
  order: number[];
  /** Finish time (ms) per ball, indexed parallel to `order`. */
  finishTimesMs: number[];
}

export interface ProvablyFairBlock {
  commitment: string; // sha256:<hex>, published pre-round
  serverSeed: string | null; // hex, null until revealed
  clientSeed: string; // "pool:<id>:<day>"
  nonce: number;
}

export interface CourseManifest {
  id: string;
  version: number;
  /** sha256 of the canonical course bytes — pins the exact geometry. */
  hash: string;
}

export interface Recording {
  schema: "marbles2d/recording/v1";
  roundId: string;
  poolId: string;
  /** Version/build hash of @marbles-race/core that produced this (verifier checks it). */
  coreVersion: string;
  provablyFair: ProvablyFairBlock;
  constants: PhysicsConstants;
  course: CourseManifest;
  balls: BallSpawnInfo[];
  frames: Frame[];
  events: RecordingEvent[];
  result: RaceResult;
}

/** Default physics constants (frozen; any change bumps SIMULATOR_VERSION). */
export const DEFAULT_CONSTANTS: PhysicsConstants = {
  tickHz: 120,
  substeps: 4,
  dragK: 0.001,
  ballBallRestitution: 0.85,
  snapshotHz: 30,
  maxRaceMs: 90_000,
};
