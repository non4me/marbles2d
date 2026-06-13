// Content model (spec 04). The five versioned, immutable-after-publish artifacts
// that the backend, admin and verifier all share: Track Segment, Obstacle
// Definition, Ball Definition, Content Pool (+ the Recording, which already lives
// in schemas/types as it is the simulator's output). JSON Schemas are GENERATED
// from these TS types (spec 04 §"JSON Schema файлы": ts-json-schema-generator) —
// so these interfaces are the single source of truth, and every field name /
// optionality here becomes the wire contract.
//
// Collider geometry reuses the engine's Collider (schemas/types) rather than
// re-declaring the spec's `{type:...}` shape: a segment's staticColliders ARE
// engine colliders, and one definition keeps the physics and the content model
// from drifting (the spec's `type` is just `kind` here).

import type { Vec2Lit, Collider, StateFnId } from "../schemas/types.js";

// ---- shared lifecycle (spec 04 §"Версионирование артефактов") --------------

/** Artifact lifecycle. A published artifact is immutable in-place; an edit makes a new version. */
export type ArtifactStatus = "draft" | "published" | "deprecated" | "archived";
/** Pools have their own active/inactive lifecycle. */
export type PoolStatus = "draft" | "active" | "deprecated" | "archived";

/** Fields every versioned artifact carries. `id` is stable forever; `version` increments per publish. */
export interface ArtifactMeta {
  id: string;
  /** semver-like integer, ≥1, bumped on every published edit. */
  version: number;
  status: ArtifactStatus;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt?: string;
  publishedAt?: string;
  author?: string;
}

// ---- Track Segment (spec 04 §"Сегмент трека") ------------------------------

export interface VelocityEnvelope {
  min: number;
  max: number;
}
/** A segment connection point. `weight` (out ports only) biases the track generator. */
export interface SegmentPort {
  id: string;
  position: Vec2Lit;
  direction: Vec2Lit;
  velocityEnvelope: VelocityEnvelope;
  width: number;
  /** out-port only: balancing hint for the generator (shares across out ports ≈ 1). */
  weight?: number;
}
export interface SegmentPorts {
  in: SegmentPort[];
  out: SegmentPort[];
}
/** Art asset reference for rendering (the asset bytes live in S3, not the JSON). */
export interface VisualLayer {
  assetId: string;
  z: number;
}
export interface SegmentGeometry {
  staticColliders: Collider[];
  visualLayers: VisualLayer[];
}
/** An obstacle placed in a segment: an instance bound to a specific obstacle-def version. */
export interface ObstacleInstance {
  id: string;
  ref: string;
  refVersion: number;
  position: Vec2Lit;
  /** Instance overrides for the def's parametersSchema (validated against it). */
  params: Record<string, number | Vec2Lit>;
}
/**
 * A segment's role in track assembly (spec 07 §"Финишный сегмент", `getStartSegments`
 * / `getFinishSegments`). `start` seeds the spawn band, `finish` carries the finish
 * line, `middle` (the default when omitted) is body the generator stitches between them.
 */
export type SegmentRole = "start" | "middle" | "finish";

export interface SegmentTags {
  difficulty: number;
  /** designer's subjective 1–10 chaos rating; the generator balances on it. */
  chaosLevel: number;
  durationEstimateMs: number;
  themes: string[];
  /** assembly role; absent ⇒ "middle". */
  role?: SegmentRole;
}
/** The last validator run (spec 04 §validation). Production accepts only `passed` segments. */
export interface SegmentValidation {
  lastRunAt: string;
  simulations: number;
  completionRate: number;
  /** share of balls leaving via each out-port id (must be ~balanced). */
  outDistribution: Record<string, number>;
  durationP50Ms: number;
  durationP95Ms: number;
  passed: boolean;
  passedChecks: string[];
  failedChecks: string[];
}

export interface TrackSegment extends ArtifactMeta {
  bounds: { width: number; height: number };
  ports: SegmentPorts;
  geometry: SegmentGeometry;
  obstacles: ObstacleInstance[];
  tags: SegmentTags;
  validation?: SegmentValidation;
}

// ---- Obstacle Definition (spec 04 §"Препятствие") --------------------------

export type ObstacleType = "wall" | "bumper" | "funnel" | "pendulum" | "booster" | "splitter";

/** A tunable parameter an instance may set (the def declares the bounds + default). */
export interface ObstacleParamSpec {
  type: "number";
  min: number;
  max: number;
  default: number;
  description?: string;
}
export interface ObstaclePhysics {
  /** engine kind, e.g. "kinematic_arc" for a pendulum, "static_circle" for a bumper. */
  kind: string;
  armLength?: number;
  bobRadius?: number;
  amplitudeRad?: number;
  restitution?: number;
  /** booster: impulse magnitude; other static kinds: as documented per type. */
  impulse?: number;
}
export interface ObstacleDef extends ArtifactMeta {
  type: ObstacleType;
  physics: ObstaclePhysics;
  parametersSchema: Record<string, ObstacleParamSpec>;
  /** dynamic obstacles only: the registered deterministic state function. */
  stateFn?: StateFnId;
  visual?: { assetId: string; anchor: Vec2Lit; scale: number };
  audio?: { hitSoundId: string | null; ambientSoundId: string | null };
  tags?: { category: "static" | "dynamic" | "static-trigger"; interactionType: string; difficulty: number };
}

// ---- Ball Definition (spec 04 §"Шар") --------------------------------------

/** Licensing is a compliance gate: non-original art needs a contract ref to publish. */
export type BallLicense = "original" | "public_domain" | "cc0" | `licensed:${string}`;

// Static cosmetic layers only. Dynamic/scene effects (e.g. glow) are NOT authored
// here — they're applied at render-time inside the scene, not baked into the def.
export interface BallLayer {
  type: "base" | "stripe" | "pattern" | "icon" | "shine" | "sparkle" | "text";
  shape?: string;
  assetId?: string;
  tint?: string;
  opacity?: number;
  /** Position offset within the marble, as a fraction of the radius in [-1,1]
   *  (placeable layers: stripe / icon / sparkle / text). Ignored for base/pattern/shine. */
  offsetX?: number;
  offsetY?: number;
  /** Element scale as a fraction of the radius (icon / sparkle / text). */
  size?: number;
  /** The string a `text` layer draws (e.g. initials, a short word). */
  text?: string;
}
export interface BallTrail {
  particleAssetId: string;
  tint: string;
  density: number;
}
export interface BallDef extends ArtifactMeta {
  displayNameLocalized?: Record<string, string>;
  collection?: string;
  layers: BallLayer[];
  trail?: BallTrail;
  /** ALWAYS null in production — balls are physically identical (ADR-004). */
  physicsOverride: null;
  metadata: { license: BallLicense; releaseEvent?: string; tags: string[] };
}

// ---- Content Pool (spec 04 §"Content Pool") --------------------------------

export interface PoolSegmentRef {
  id: string;
  minVersion: number;
}
export interface TrackGenerationConfig {
  minSegments: number;
  maxSegments: number;
  targetChaosLevel: number;
  targetDurationMs: number;
  durationVarianceMs: number;
}
export interface ContentPool {
  id: string;
  version: number;
  status: PoolStatus;
  name: string;
  segments: PoolSegmentRef[];
  /** ball-def ids in this pool. */
  balls: string[];
  /** null ⇒ all published obstacles allowed; else the only allowed obstacle-def ids. */
  obstaclesAllowList: string[] | null;
  trackGenerationConfig: TrackGenerationConfig;
  ballCount: number;
  activeFrom: string;
  activeTo: string | null;
  createdAt: string;
}

/** Discriminated union over all publishable artifacts (segment/obstacle/ball). */
export type ContentArtifact = TrackSegment | ObstacleDef | BallDef;
