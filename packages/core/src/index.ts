// @marbles-race/core — FULL entry point (backend, verifier, admin).
//
// The single source of simulation truth. The player imports the physics-free
// "@marbles-race/core/replay" entry instead (see replay.ts), so its bundle
// never pulls in physics/track-gen symbols.

// --- math ---
export type { Vec2 } from "./math/vec2.js";
export * as vec from "./math/vec2.js";
export * as ops from "./math/ops.js";

// --- crypto / provably-fair ---
export { toHex, fromHex, concat, utf8, bytesEqual } from "./crypto/bytes.js";
export { sha256 } from "./crypto/sha256.js";
export { hmacSha256 } from "./crypto/hmac.js";
export {
  COMMIT_PREFIX,
  commit,
  verifyCommit,
  clientSeed,
  compositeSeed,
} from "./crypto/seed.js";
export type { SeedInputs } from "./crypto/seed.js";

// --- rng ---
export { Xoshiro256ss } from "./rng/xoshiro256.js";

// --- schemas / types ---
export * from "./schemas/types.js";

// --- recording ---
export { canonicalize, canonicalHash } from "./recording/canonical.js";

// --- obstacles ---
export { pendulumSineV1, bobPosition, STATE_FN_IDS } from "./obstacles/registry.js";

// --- physics / simulation ---
export { SIMULATOR_VERSION } from "./physics/version.js";
export {
  collideSegment,
  collideArc,
  collideCircleStatic,
  collideBallBall,
  type Body,
} from "./physics/collide.js";
export {
  simulateRound,
  recordingHash,
  courseHash,
  type SimulateParams,
  type SeedTriple,
} from "./physics/simulate.js";

// --- analysis / fairness probe (tooling; never part of round consensus) ---
export {
  fairnessReport,
  assessFairness,
  DEFAULT_THRESHOLDS,
  type DistributionParams,
  type FairnessReport,
  type FairnessThresholds,
  type CourseVerdict,
} from "./analysis/fairness.js";

// --- analysis / odds (RTP via payout multipliers; tooling) ---
export {
  estimateMarketCounts,
  mergeMarketCounts,
  priceWinnerMarket,
  priceTop3Market,
  buildOddsBook,
  DEFAULT_PRICING,
  type OddsParams,
  type MarketCounts,
  type PricingConfig,
  type MarketPrice,
  type OddsBook,
} from "./analysis/odds.js";

// --- content model (spec 04: segment/obstacle/ball/pool + lifecycle + validators) ---
export * from "./content/index.js";

// --- track generation (spec 07: segment→course assembly + segment/track validators) ---
export * from "./trackgen/index.js";

// --- fixtures (demo/test content; production content is authored in the admin, M9) ---
export { buildDemoCourse, DEMO_BALLS } from "./fixtures/demoCourse.js";
export {
  DEMO_OBSTACLES,
  DEMO_BALL_DEFS,
  DEMO_SEGMENTS,
  DEMO_POOL,
  buildDemoRegistry,
} from "./fixtures/demoContent.js";
export {
  GENERATED_SEGMENTS,
  GENERATED_POOL,
  buildGeneratedRegistry,
} from "./fixtures/trackSegments.js";
