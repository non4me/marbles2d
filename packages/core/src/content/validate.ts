// Content validators (spec 04 + 08 admin "in-browser validator"). Structural and
// semantic checks that gate an artifact before it can be published / enter a pool.
// Pure functions returning a list of issues (no throwing) so the admin can show
// them inline; the same code runs server-side as the publish gate. The heavy
// behavioural checks (completionRate, out-distribution balance, EV-bias) live in
// analysis/fairness — these are the cheap static invariants.

import type {
  BallDef,
  ContentPool,
  ObstacleDef,
  ObstacleInstance,
  TrackSegment,
} from "./types.js";

export interface ValidationIssue {
  path: string;
  message: string;
}
export interface ValidationResult {
  ok: boolean;
  errors: ValidationIssue[];
}

const OBSTACLE_TYPES = new Set(["wall", "bumper", "funnel", "pendulum", "booster", "splitter"]);
const DYNAMIC_TYPES = new Set(["pendulum"]);
const finite = (n: unknown): boolean => typeof n === "number" && Number.isFinite(n);

class Issues {
  readonly list: ValidationIssue[] = [];
  check(cond: boolean, path: string, message: string): void {
    if (!cond) this.list.push({ path, message });
  }
  result(): ValidationResult {
    return { ok: this.list.length === 0, errors: this.list };
  }
}

function checkMeta(i: Issues, a: { id: string; version: number; name: string }): void {
  i.check(a.id.length > 0, "id", "id must be non-empty");
  i.check(Number.isInteger(a.version) && a.version >= 1, "version", "version must be an integer ≥1");
  i.check(a.name.trim().length > 0, "name", "name must be non-empty");
}

// ---- Track Segment ---------------------------------------------------------

export function validateSegment(seg: TrackSegment): ValidationResult {
  const i = new Issues();
  checkMeta(i, seg);
  i.check(seg.bounds.width > 0 && seg.bounds.height > 0, "bounds", "bounds must be positive");
  i.check(seg.ports.in.length >= 1, "ports.in", "a segment needs at least one in-port");
  i.check(seg.ports.out.length >= 1, "ports.out", "a segment needs at least one out-port");

  const withinBounds = (p: { x: number; y: number }): boolean =>
    finite(p.x) && finite(p.y) && p.x >= 0 && p.x <= seg.bounds.width && p.y >= 0 && p.y <= seg.bounds.height;

  for (const [side, ports] of [["in", seg.ports.in], ["out", seg.ports.out]] as const) {
    for (let k = 0; k < ports.length; k++) {
      const p = ports[k]!;
      const at = `ports.${side}[${k}]`;
      i.check(p.width > 0, `${at}.width`, "port width must be positive");
      i.check(
        finite(p.velocityEnvelope.min) && finite(p.velocityEnvelope.max) &&
          p.velocityEnvelope.min >= 0 && p.velocityEnvelope.min <= p.velocityEnvelope.max,
        `${at}.velocityEnvelope`, "velocityEnvelope must satisfy 0 ≤ min ≤ max",
      );
      i.check(p.direction.x !== 0 || p.direction.y !== 0, `${at}.direction`, "direction must be non-zero");
    }
  }
  // out-port weights, if used, must be present on all and sum to ~1 (a balancing hint).
  const weighted = seg.ports.out.filter((p) => p.weight !== undefined);
  if (weighted.length > 0) {
    i.check(weighted.length === seg.ports.out.length, "ports.out[].weight", "weight must be set on all out-ports or none");
    const sum = weighted.reduce((s, p) => s + (p.weight ?? 0), 0);
    i.check(Math.abs(sum - 1) <= 0.01, "ports.out[].weight", `out-port weights must sum to ~1 (got ${sum.toFixed(3)})`);
  }

  for (let c = 0; c < seg.geometry.staticColliders.length; c++) {
    const col = seg.geometry.staticColliders[c]!;
    const at = `geometry.staticColliders[${c}]`;
    i.check(finite(col.restitution) && col.restitution >= 0 && col.restitution <= 1, `${at}.restitution`, "restitution must be in [0,1]");
    i.check(finite(col.friction) && col.friction >= 0, `${at}.friction`, "friction must be ≥0");
  }

  const instIds = new Set<string>();
  for (let o = 0; o < seg.obstacles.length; o++) {
    const inst = seg.obstacles[o]!;
    const at = `obstacles[${o}]`;
    i.check(!instIds.has(inst.id), `${at}.id`, `duplicate obstacle instance id "${inst.id}"`);
    instIds.add(inst.id);
    i.check(inst.ref.length > 0, `${at}.ref`, "obstacle instance must reference a definition");
    i.check(Number.isInteger(inst.refVersion) && inst.refVersion >= 1, `${at}.refVersion`, "refVersion must be an integer ≥1");
    i.check(withinBounds(inst.position), `${at}.position`, "obstacle position must lie within the segment bounds");
  }
  return i.result();
}

/** Validate an obstacle instance's params against its definition's parametersSchema. */
export function validateInstanceParams(inst: ObstacleInstance, def: ObstacleDef): ValidationResult {
  const i = new Issues();
  i.check(inst.ref === def.id, "ref", `instance ref "${inst.ref}" does not match def "${def.id}"`);
  for (const [key, spec] of Object.entries(def.parametersSchema)) {
    const v = inst.params[key];
    if (v === undefined) continue; // omitted ⇒ the def's default applies
    i.check(typeof v === "number", `params.${key}`, "expected a number");
    if (typeof v === "number") {
      i.check(v >= spec.min && v <= spec.max, `params.${key}`, `must be in [${spec.min}, ${spec.max}]`);
    }
  }
  return i.result();
}

// ---- Obstacle Definition ---------------------------------------------------

export function validateObstacleDef(def: ObstacleDef): ValidationResult {
  const i = new Issues();
  checkMeta(i, def);
  i.check(OBSTACLE_TYPES.has(def.type), "type", `unknown obstacle type "${def.type}"`);
  i.check(def.physics !== undefined && def.physics.kind.length > 0, "physics.kind", "physics.kind is required");
  for (const [key, spec] of Object.entries(def.parametersSchema)) {
    i.check(
      finite(spec.min) && finite(spec.max) && finite(spec.default) && spec.min <= spec.default && spec.default <= spec.max,
      `parametersSchema.${key}`, "must satisfy min ≤ default ≤ max",
    );
  }
  // Dynamic obstacles need a registered deterministic state function.
  if (DYNAMIC_TYPES.has(def.type)) {
    i.check(def.stateFn !== undefined, "stateFn", `dynamic obstacle "${def.type}" requires a stateFn`);
  }
  return i.result();
}

// ---- Ball Definition -------------------------------------------------------

const LICENSE_OK = (l: string): boolean =>
  l === "original" || l === "public_domain" || l === "cc0" || l.startsWith("licensed:");

export function validateBallDef(def: BallDef): ValidationResult {
  const i = new Issues();
  checkMeta(i, def);
  // ADR-004: balls are physically identical — physicsOverride must be null. HARD.
  i.check((def.physicsOverride as unknown) === null, "physicsOverride", "physicsOverride must be null (ADR-004: no per-ball physics)");
  i.check(def.layers.length >= 1, "layers", "a ball needs at least one layer");
  i.check(def.layers.filter((l) => l.type === "base").length === 1, "layers", "exactly one 'base' layer is required");
  i.check(LICENSE_OK(def.metadata.license), "metadata.license", `invalid license "${def.metadata.license}"`);
  i.check(Array.isArray(def.metadata.tags), "metadata.tags", "tags must be an array");
  return i.result();
}

// ---- Content Pool ----------------------------------------------------------

export function validateContentPool(pool: ContentPool): ValidationResult {
  const i = new Issues();
  i.check(pool.id.length > 0, "id", "id must be non-empty");
  i.check(Number.isInteger(pool.version) && pool.version >= 1, "version", "version must be an integer ≥1");
  i.check(pool.name.trim().length > 0, "name", "name must be non-empty");
  i.check(pool.ballCount >= 2, "ballCount", "ballCount must be ≥2");
  i.check(pool.balls.length >= pool.ballCount, "balls", `pool must list ≥ ballCount (${pool.ballCount}) balls`);
  i.check(new Set(pool.balls).size === pool.balls.length, "balls", "ball ids must be unique");
  i.check(pool.segments.length >= 1, "segments", "pool needs at least one segment");
  for (let s = 0; s < pool.segments.length; s++) {
    i.check(Number.isInteger(pool.segments[s]!.minVersion) && pool.segments[s]!.minVersion >= 1,
      `segments[${s}].minVersion`, "minVersion must be an integer ≥1");
  }
  const g = pool.trackGenerationConfig;
  i.check(g.minSegments >= 1 && g.minSegments <= g.maxSegments, "trackGenerationConfig", "must satisfy 1 ≤ minSegments ≤ maxSegments");
  i.check(g.targetChaosLevel >= 1 && g.targetChaosLevel <= 10, "trackGenerationConfig.targetChaosLevel", "must be in [1,10]");
  i.check(g.targetDurationMs > 0 && g.durationVarianceMs >= 0, "trackGenerationConfig", "durations must be positive / non-negative");
  i.check(pool.activeFrom.length > 0, "activeFrom", "activeFrom is required");
  return i.result();
}

// ---- Referential integrity (a pool against the artifacts it references) ----

export interface ContentRegistry {
  /** Latest published version available for a segment id, or undefined if none. */
  segment(id: string): TrackSegment | undefined;
  ball(id: string): BallDef | undefined;
  obstacle(id: string): ObstacleDef | undefined;
}

/**
 * Cross-check that every reference a pool makes resolves to a PUBLISHED artifact at
 * a sufficient version, and that each segment's obstacle refs are themselves
 * resolvable and allowed by the pool's allow-list. This is the publish-time gate
 * that stops a pool from going active with dangling content (spec 04 lifecycle).
 */
export function validatePoolReferences(pool: ContentPool, registry: ContentRegistry): ValidationResult {
  const i = new Issues();
  const isLive = (status: string): boolean => status === "published" || status === "active";

  for (let s = 0; s < pool.segments.length; s++) {
    const ref = pool.segments[s]!;
    const seg = registry.segment(ref.id);
    if (!seg) { i.check(false, `segments[${s}]`, `unknown segment "${ref.id}"`); continue; }
    i.check(isLive(seg.status), `segments[${s}]`, `segment "${ref.id}" is "${seg.status}", not published`);
    i.check(seg.version >= ref.minVersion, `segments[${s}]`, `segment "${ref.id}" v${seg.version} < required minVersion ${ref.minVersion}`);
    i.check(seg.validation?.passed === true, `segments[${s}]`, `segment "${ref.id}" has no passing validation run`);
    // obstacle instances inside the segment must resolve and be allowed.
    for (let o = 0; o < seg.obstacles.length; o++) {
      const inst = seg.obstacles[o]!;
      const obs = registry.obstacle(inst.ref);
      const at = `segments[${s}].obstacles[${o}]`;
      if (!obs) { i.check(false, at, `unknown obstacle "${inst.ref}"`); continue; }
      i.check(obs.version >= inst.refVersion, at, `obstacle "${inst.ref}" v${obs.version} < pinned refVersion ${inst.refVersion}`);
      if (pool.obstaclesAllowList !== null) {
        i.check(pool.obstaclesAllowList.includes(inst.ref), at, `obstacle "${inst.ref}" not in the pool allow-list`);
      }
    }
  }
  for (let b = 0; b < pool.balls.length; b++) {
    const ball = registry.ball(pool.balls[b]!);
    if (!ball) { i.check(false, `balls[${b}]`, `unknown ball "${pool.balls[b]}"`); continue; }
    i.check(isLive(ball.status), `balls[${b}]`, `ball "${pool.balls[b]}" is "${ball.status}", not published`);
  }
  return i.result();
}
