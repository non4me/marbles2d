// The deterministic simulator — the spine. Given a seed and a course, it runs a
// fixed 120 Hz × 4-substep loop with a frozen update order and produces a
// Recording whose canonical bytes are identical on every engine/CPU for the same
// inputs. No wall-clock, no Math.random; the single PRNG instance is drawn in a
// fixed, documented order (§5.1, §5.5).

import { Xoshiro256ss } from "../rng/xoshiro256.js";
import { compositeSeed, commit } from "../crypto/seed.js";
import { toHex } from "../crypto/bytes.js";
import { canonicalHash } from "../recording/canonical.js";
import { bobPosition } from "../obstacles/registry.js";
import {
  collideSegment,
  collideArc,
  collideCircleStatic,
  type Body,
} from "./collide.js";
import { SIMULATOR_VERSION } from "./version.js";
import {
  DEFAULT_CONSTANTS,
  type BallSpawnInfo,
  type CourseDesc,
  type Frame,
  type FrameBall,
  type PhysicsConstants,
  type RaceResult,
  type Recording,
  type RecordingEvent,
} from "../schemas/types.js";

export interface SeedTriple {
  /** 32-byte secret server seed. */
  serverSeed: Uint8Array;
  /** Publicly re-derivable client seed (e.g. "pool:id:day"). */
  clientSeed: string;
  /** Round index within the pool. */
  nonce: number;
}

export interface SimulateParams {
  roundId: string;
  poolId: string;
  course: CourseDesc;
  /** Ball definitions, one per spawn slot, in ball-id order. */
  balls: BallSpawnInfo[];
  seed: SeedTriple;
  constants?: PhysicsConstants;
  /** Reveal the server seed in the recording (post-round). Default false. */
  revealSeed?: boolean;
}

interface SimBall extends Body {
  id: number;
  spin: number;
  finished: boolean;
  finishMs: number;
  place: number;
}

const snapshot = (tMs: number, balls: SimBall[]): Frame => {
  const out: FrameBall[] = new Array<FrameBall>(balls.length);
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i]!;
    out[i] = { id: b.id, x: b.x, y: b.y, vx: b.vx, vy: b.vy, spin: b.spin };
  }
  return { t: tMs, balls: out };
};

/** Run one round and produce its Recording. Pure & deterministic. */
export function simulateRound(p: SimulateParams): Recording {
  const c = p.constants ?? DEFAULT_CONSTANTS;
  const course = p.course;
  const n = course.spawns.length;

  const seedBytes = compositeSeed(p.seed);
  const rng = new Xoshiro256ss(seedBytes);

  // --- spawn balls (seed-derived start jitter, drawn in id order: x then vx) ---
  const balls: SimBall[] = new Array<SimBall>(n);
  for (let i = 0; i < n; i++) {
    const slot = course.spawns[i]!;
    const x = slot.x + rng.nextRange(-course.spawn.xJitter, course.spawn.xJitter);
    const vx = rng.nextRange(-course.spawn.vxJitter, course.spawn.vxJitter);
    balls[i] = { id: i, x, y: slot.y, vx, vy: course.spawn.vy0, spin: 0, finished: false, finishMs: -1, place: -1 };
  }

  const r = course.ballRadius;
  const dt = 1 / c.tickHz;
  const h = dt / c.substeps;
  const gx = course.gravity.x;
  const gy = course.gravity.y;
  const dragK = c.dragK;
  const numObs = course.obstacles.length;
  const finishY = course.finishY;
  const pacing = course.pacing;

  // Rising-edge state so an event fires once per contact, not every overlapping tick.
  const obstacleTouch = new Array<boolean>(n * numObs).fill(false);
  const pairTouch = new Array<boolean>(n * n).fill(false);
  const bobX = new Array<number>(numObs).fill(0);
  const bobY = new Array<number>(numObs).fill(0);
  // Per-ball accumulators for order-independent (Jacobi) ball-ball resolution.
  const accDx = new Array<number>(n).fill(0);
  const accDy = new Array<number>(n).fill(0);
  const accVx = new Array<number>(n).fill(0);
  const accVy = new Array<number>(n).fill(0);
  const ballDiam = 2 * r;
  const ballDiam2 = ballDiam * ballDiam;

  const frames: Frame[] = [snapshot(0, balls)];
  const events: RecordingEvent[] = [];
  const snapIntervalSec = 1 / c.snapshotHz;
  let nextSnapSec = snapIntervalSec;

  let placeCounter = 0;
  const maxSec = c.maxRaceMs / 1000;
  let tSec = 0;

  const stepSubstep = (subTimeMs: number): void => {
    // 1. forces (gravity + linear drag), then 2. integrate — both in id order.
    for (let i = 0; i < n; i++) {
      const b = balls[i]!;
      if (b.finished) continue;
      b.vx += (gx - dragK * b.vx) * h;
      b.vy += (gy - dragK * b.vy) * h;
    }
    for (let i = 0; i < n; i++) {
      const b = balls[i]!;
      if (b.finished) continue;
      b.x += b.vx * h;
      b.y += b.vy * h;
      b.spin += (b.vx / r) * h;
    }
    // 3. dynamic obstacle positions at this substep time.
    for (let o = 0; o < numObs; o++) {
      const pos = bobPosition(course.obstacles[o]!, subTimeMs);
      bobX[o] = pos.x;
      bobY[o] = pos.y;
    }
    // 4. collisions: ball↔static (id, then collider idx), ball↔obstacle, ball↔ball (i<j).
    for (let i = 0; i < n; i++) {
      const b = balls[i]!;
      if (b.finished) continue;
      for (let ci = 0; ci < course.colliders.length; ci++) {
        const col = course.colliders[ci]!;
        if (col.kind === "segment") collideSegment(b, col, r);
        else if (col.kind === "arc") collideArc(b, col, r);
        else collideCircleStatic(b, col.center.x, col.center.y, col.radius, col.restitution, r);
      }
      for (let o = 0; o < numObs; o++) {
        const ob = course.obstacles[o]!;
        const hit = collideCircleStatic(b, bobX[o]!, bobY[o]!, ob.bobRadius, ob.restitution, r);
        const idx = i * numObs + o;
        if (hit && !obstacleTouch[idx]) events.push({ t: subTimeMs, type: "obstacle_hit", ballId: b.id, obstacleId: ob.id });
        obstacleTouch[idx] = hit;
      }
    }
    // ball↔ball — ORDER-INDEPENDENT (Jacobi). Every pair correction is computed
    // from the substep-start state (only accumulators are written in the loop),
    // then applied together below. This makes the result independent of the i<j
    // iteration order, so a low-id ball gets no systematic edge — a hard
    // requirement for a provably-fair race (equal-mass split, same as collideBallBall).
    for (let i = 0; i < n; i++) { accDx[i] = 0; accDy[i] = 0; accVx[i] = 0; accVy[i] = 0; }
    const rest = c.ballBallRestitution;
    for (let i = 0; i < n; i++) {
      const a = balls[i]!;
      if (a.finished) continue;
      for (let j = i + 1; j < n; j++) {
        const b = balls[j]!;
        if (b.finished) continue;
        const idx = i * n + j;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= ballDiam2) { pairTouch[idx] = false; continue; }
        const d = Math.sqrt(d2);
        let nx: number, ny: number;
        if (d > 1e-9) { nx = dx / d; ny = dy / d; } else { nx = 0; ny = 1; }
        const half = (ballDiam - d) * 0.5;
        accDx[i] = accDx[i]! - nx * half; accDy[i] = accDy[i]! - ny * half;
        accDx[j] = accDx[j]! + nx * half; accDy[j] = accDy[j]! + ny * half;
        const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (vn < 0) {
          const jimp = (-(1 + rest) * vn) * 0.5;
          accVx[i] = accVx[i]! - nx * jimp; accVy[i] = accVy[i]! - ny * jimp;
          accVx[j] = accVx[j]! + nx * jimp; accVy[j] = accVy[j]! + ny * jimp;
        }
        if (!pairTouch[idx]) events.push({ t: subTimeMs, type: "collision_ball_ball", ballIds: [a.id, b.id] });
        pairTouch[idx] = true;
      }
    }
    for (let i = 0; i < n; i++) {
      const b = balls[i]!;
      if (b.finished) continue;
      b.x += accDx[i]!; b.y += accDy[i]!;
      b.vx += accVx[i]!; b.vy += accVy[i]!;
    }
    // 5. pacing (default-OFF, R16): cap terminal speed and floor the downward
    // component so marbles keep flowing and never stall. id order; portable ops.
    if (pacing) {
      const maxSp = pacing.maxSpeed;
      const maxSp2 = maxSp * maxSp;
      const minDown = pacing.minDownSpeed;
      for (let i = 0; i < n; i++) {
        const b = balls[i]!;
        if (b.finished) continue;
        const sp2 = b.vx * b.vx + b.vy * b.vy;
        if (sp2 > maxSp2) {
          const inv = maxSp / Math.sqrt(sp2);
          b.vx *= inv;
          b.vy *= inv;
        }
        if (b.vy < minDown) b.vy = minDown;
      }
    }

    // 6. finish detection — SUB-TICK so place order reflects true crossing time,
    // not the 120 Hz tick boundary. Among balls crossing finishY in the same
    // substep, order by depth past the line (deeper ⇒ crossed earlier this
    // substep), then by id only as a measure-zero exact tie-break. This is fully
    // deterministic AND id-neutral — no blanket low-id advantage that would bias
    // the betting outcome.
    let crossed: SimBall[] | null = null;
    for (let i = 0; i < n; i++) {
      const b = balls[i]!;
      if (!b.finished && b.y >= finishY) (crossed ??= []).push(b);
    }
    if (crossed) {
      crossed.sort((p, q) => (q.y - finishY) - (p.y - finishY) || (p.id - q.id));
      for (const b of crossed) {
        b.finished = true;
        b.finishMs = subTimeMs;
        b.place = placeCounter++;
        events.push({ t: subTimeMs, type: "ball_finished", ballId: b.id, place: b.place });
      }
    }
  };

  // --- main fixed-timestep loop ---
  while (tSec < maxSec) {
    let allDone = true;
    for (let i = 0; i < n; i++) if (!balls[i]!.finished) { allDone = false; break; }
    if (allDone) break;

    for (let sub = 0; sub < c.substeps; sub++) {
      stepSubstep((tSec + sub * h) * 1000);
    }
    tSec += dt;
    const tMs = tSec * 1000;

    // (finish detection happens sub-tick inside stepSubstep.)

    if (tSec >= nextSnapSec - 1e-9) {
      frames.push(snapshot(tMs, balls));
      nextSnapSec += snapIntervalSec;
    }
  }

  // forceFinish: any never-finished ball gets a finish, ordered by progress
  // (further-down y first), ties by ball.id — a COMPLETE deterministic
  // permutation so a wedged marble can never yield an unsettleable result (R-containment).
  const stragglers = balls.filter((b) => !b.finished).sort((a, b) => (b.y - a.y) || (a.id - b.id));
  const forceMs = tSec * 1000;
  for (const b of stragglers) {
    b.finished = true;
    b.finishMs = forceMs;
    b.place = placeCounter++;
    events.push({ t: forceMs, type: "ball_finished", ballId: b.id, place: b.place });
  }

  frames.push(snapshot(tSec * 1000, balls));

  // --- result (place → id) ---
  const order = new Array<number>(n);
  const finishTimesMs = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const b = balls[i]!;
    order[b.place] = b.id;
    finishTimesMs[b.place] = b.finishMs;
  }
  const result: RaceResult = { order, finishTimesMs };

  const recording: Recording = {
    schema: "marbles2d/recording/v1",
    roundId: p.roundId,
    poolId: p.poolId,
    coreVersion: SIMULATOR_VERSION,
    provablyFair: {
      commitment: commit(p.seed.serverSeed),
      serverSeed: p.revealSeed ? toHex(p.seed.serverSeed) : null,
      clientSeed: p.seed.clientSeed,
      nonce: p.seed.nonce,
    },
    constants: c,
    course: { id: course.id, version: course.version, hash: courseHash(course) },
    balls: p.balls,
    frames,
    events,
    result,
  };
  return recording;
}

/** sha256 over the canonical course bytes — pins the exact geometry into the recording. */
export const courseHash = (course: CourseDesc): string => canonicalHash(course);

/** sha256 over the canonical recording bytes — the determinism/verifier fingerprint. */
export const recordingHash = (rec: Recording): string => canonicalHash(rec);
