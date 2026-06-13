// Content model barrel — the five versioned artifacts + their lifecycle and
// validators (spec 04). Imported by the backend (publish/serve), the admin
// (author/validate) and the verifier (resolve referenced versions).

export type {
  ArtifactStatus,
  PoolStatus,
  ArtifactMeta,
  VelocityEnvelope,
  SegmentPort,
  SegmentPorts,
  VisualLayer,
  SegmentGeometry,
  ObstacleInstance,
  SegmentTags,
  SegmentRole,
  SegmentValidation,
  TrackSegment,
  ObstacleType,
  ObstacleParamSpec,
  ObstaclePhysics,
  ObstacleDef,
  BallLicense,
  BallLayer,
  BallTrail,
  BallDef,
  PoolSegmentRef,
  TrackGenerationConfig,
  ContentPool,
  ContentArtifact,
} from "./types.js";

export {
  deepFreeze,
  contentHash,
  publish,
  revise,
  transition,
  type Published,
} from "./lifecycle.js";

export {
  validateSegment,
  validateObstacleDef,
  validateBallDef,
  validateContentPool,
  validateInstanceParams,
  validatePoolReferences,
  type ValidationIssue,
  type ValidationResult,
  type ContentRegistry,
} from "./validate.js";
