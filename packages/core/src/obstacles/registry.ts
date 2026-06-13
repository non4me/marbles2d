// Deterministic obstacle state functions. Each is a PURE function of time and
// parameters — no randomness after spawn — so the server, verifier and (debug)
// admin all compute the identical bob trajectory. The registry is a closed enum
// in code, never data (a JSON cannot introduce a new motion law). All trig goes
// through math/ops (the transcendental quarantine, §5.5).

import { sin, cos } from "../math/ops.js";
import type { PendulumObstacle, StateFnId, Vec2Lit } from "../schemas/types.js";

export interface PendulumParams {
  periodMs: number;
  phase: number;
  amplitudeRad: number;
}

/**
 * Sine-driven pendulum angle (radians) at time `tMs`. Angle is measured from
 * straight-down; angle(t) = amplitude · sin(2π·t/period + phase). `tMs` is ms
 * from race start — the unit is part of the contract (a seconds-vs-ms mix-up
 * here is exactly the kind of irreversible bug the spec warns about).
 */
export function pendulumSineV1(tMs: number, p: PendulumParams): number {
  const omega = (2 * Math.PI) / p.periodMs; // Math.PI is an exact constant (not quarantined)
  return p.amplitudeRad * sin(omega * tMs + p.phase);
}

/**
 * Rotor angle (radians) at time `tMs`: angle(t) = 2π·t/period + phase — a constant
 * angular velocity, UNBOUNDED in t (unlike the pendulum's bounded sine swing). Fed
 * through the same `bobPosition` (pivot + armLength·(sin, cos)), the bob orbits the
 * pivot in a full circle — a spinner knob. Placing k instances at one pivot with
 * phases 2π·j/k makes a k-arm spinner. `amplitudeRad` is unused. Numerically the
 * same class as the pendulum's large-argument sin (V8 ships a software fdlibm sin,
 * bit-identical across CPUs — the determinism gate confirms).
 */
export function rotorLinearV1(tMs: number, p: PendulumParams): number {
  const omega = (2 * Math.PI) / p.periodMs;
  return omega * tMs + p.phase;
}

const STATE_FNS: Record<StateFnId, (tMs: number, p: PendulumParams) => number> = {
  pendulum_sine_v1: pendulumSineV1,
  rotor_linear_v1: rotorLinearV1,
};

/** Ordered list of registered stateFns — hashed into the SIMULATOR_VERSION snapshot. */
export const STATE_FN_IDS: readonly StateFnId[] = ["pendulum_sine_v1", "rotor_linear_v1"];

/**
 * World position of a pendulum bob at time `tMs`. With +Y down, angle 0 puts the
 * bob straight below the pivot at distance armLength.
 */
export function bobPosition(ob: PendulumObstacle, tMs: number): Vec2Lit {
  const fn = STATE_FNS[ob.stateFn];
  const angle = fn(tMs, ob.params);
  return {
    x: ob.pivot.x + ob.armLength * sin(angle),
    y: ob.pivot.y + ob.armLength * cos(angle),
  };
}
