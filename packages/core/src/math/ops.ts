// THE single quarantine for non-portable transcendental libm calls.
//
// IEEE-754 +,-,*,/ and sqrt are correctly-rounded and bitwise-identical across
// every conforming engine and CPU; Math.sin/cos/exp/pow/etc. are NOT — their
// last bits differ between libm implementations and (via FMA contraction) even
// between CPU architectures. The whole game is bitwise reproducibility, so every
// transcendental in the kernel funnels through here. The ESLint rule
// `no-restricted-properties` forbids `Math.<transcendental>` anywhere else in
// core/src; this file is the one exemption (IMPLEMENTATION-PLAN.md §5.5).
//
// Why this matters operationally: the cross-architecture determinism gate
// (amd64 cert/prod vs arm64 dev) treats Linux/amd64 as canonical truth. If it
// ever diverges, the fix — fixed-point or own-trig implementations — is applied
// HERE, in one file, and nowhere else. Keep this module tiny and pure.

/** Sine. Used by the pendulum obstacle stateFn. Non-portable — see file header. */
export const sin = (x: number): number => Math.sin(x);

/** Cosine. Non-portable — see file header. */
export const cos = (x: number): number => Math.cos(x);

/** atan2(y, x) in (-π, π]. Used by arc-collider angle tests. Non-portable. */
export const atan2 = (y: number, x: number): number => Math.atan2(y, x);

/** e**x. Used by track-generation candidate scoring (chaos balance). Non-portable. */
export const exp = (x: number): number => Math.exp(x);

/** base**exponent. Used by track-generation recency damping. Non-portable. */
export const pow = (base: number, exponent: number): number => Math.pow(base, exponent);

/**
 * Square root. IEEE-754 mandates sqrt be correctly rounded, so it IS
 * cross-engine bitwise-stable — re-exported here only for a single import site,
 * not because it needs quarantine. Safe in any hot path.
 */
export const sqrt = (x: number): number => Math.sqrt(x);
