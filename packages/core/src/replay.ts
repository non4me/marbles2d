// @marbles-race/core/replay — PLAYER entry point. Physics-free by construction.
//
// The player only renders a Recording it already received; it never simulates.
// This entry therefore exposes ONLY recording (de)serialization + the
// provably-fair read surface (so the player can show a "verified" badge) and
// must NOT re-export the PRNG, physics, or track generator. A CI check asserts
// the player bundle contains no physics symbols (IMPLEMENTATION-PLAN.md §7).

export type { Vec2 } from "./math/vec2.js";

// Provably-fair display surface (no secret, no simulation).
export { toHex, fromHex, bytesEqual } from "./crypto/bytes.js";
export { sha256 } from "./crypto/sha256.js";
export { COMMIT_PREFIX, commit, verifyCommit } from "./crypto/seed.js";

// (Recording types + the linear-interpolation RecordingPlayer land here in M2/M3.)
