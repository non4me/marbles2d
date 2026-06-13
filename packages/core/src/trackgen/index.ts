// Track generation barrel (spec 07): deterministic segment→course assembly + the
// segment/track validators. Imported by the backend (round generation) and the
// admin (the validators run in-browser on authored segments, M9).

export {
  isCompatible,
  DEFAULT_COMPATIBILITY,
  type CompatibilityConfig,
} from "./ports.js";

export {
  scoreCandidate,
  pickWeighted,
  pickRandom,
  DEFAULT_SCORING,
  type ScoringConfig,
  type Candidate,
  type Scored,
  type AssemblyView,
} from "./score.js";

export {
  translateCollider,
  segmentColliders,
  segmentObstacles,
  instanceToObstacle,
  compileTrack,
  type PlacedSegment,
  type CompileOptions,
} from "./compile.js";

export {
  generateTrack,
  deriveTrackgenSeed,
  type GenerateParams,
  type GeneratedTrack,
} from "./generate.js";

export {
  validateSegmentDistribution,
  type SegmentValidatorOptions,
  type SegmentDistribution,
} from "./validateSegment.js";

export {
  validateTrack,
  type TrackValidatorOptions,
  type TrackValidation,
} from "./validateTrack.js";
