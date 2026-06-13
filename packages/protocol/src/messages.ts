// Player ↔ Host postMessage contract v1.0 (spec 03). This is the API integrators
// code against, so it is versioned in EVERY message (protocolVersion) and changes
// only by the documented compat policy. Zero runtime deps — pure types + a couple
// of guards.

export const PROTOCOL_VERSION = "1.0" as const;
export type ProtocolVersion = typeof PROTOCOL_VERSION;

export interface BaseMessage {
  protocolVersion: ProtocolVersion;
  type: string;
}

// ---- Host → Player ---------------------------------------------------------

export interface InitMessage extends BaseMessage {
  type: "INIT";
  playerToken: string;
  locale: string;
  theme: { preset: "dark" | "light"; brandColor?: string; logo?: string };
  features: {
    sound: boolean;
    animations: "full" | "reduced";
    winnerDance: boolean;
    socialOverlay: boolean;
  };
  poolId: string;
}
export interface BetLockMessage extends BaseMessage {
  type: "BET_LOCK";
  reason?: "timeout" | "operator_lock";
}
export interface ResizeMessage extends BaseMessage {
  type: "RESIZE";
  width: number;
  height: number;
}
export interface MuteMessage extends BaseMessage { type: "MUTE" | "UNMUTE" }
export interface SetLocaleMessage extends BaseMessage { type: "SET_LOCALE"; locale: string }
export interface DestroyMessage extends BaseMessage { type: "DESTROY" }

export type HostToPlayer =
  | InitMessage | BetLockMessage | ResizeMessage | MuteMessage | SetLocaleMessage | DestroyMessage;

// ---- Player → Host ---------------------------------------------------------

export interface ReadyMessage extends BaseMessage {
  type: "READY";
  playerVersion: string;
  capabilities: { maxFps: number; webgl: 1 | 2; webgpu: boolean };
}
export interface InitializedMessage extends BaseMessage { type: "INITIALIZED" }

export interface BallSummary {
  id: number;
  ballDef: string;
  colorLabel: string;
  displayName: string;
}
export interface BettingOption { available: boolean; payoutMultiplier: number }
export interface BettingPhaseMessage extends BaseMessage {
  type: "BETTING_PHASE";
  roundId: string;
  startedAt: number;
  endsAt: number;
  track: { estimatedDurationMs: number; segments: string[]; obstacleCount: number; chaosLevel: number };
  balls: BallSummary[];
  bettingOptions: { winner: BettingOption; top3: BettingOption; exactOrder: BettingOption };
  provablyFair: { seedCommit: string };
}
export interface RaceStartedMessage extends BaseMessage {
  type: "RACE_STARTED";
  roundId: string;
  /** Server-authoritative race start (unix ms). The player anchors its playhead to
   * THIS, not local time, so a mid-race joiner is in sync (R14). */
  startedAt: number;
}
export interface ProgressMessage extends BaseMessage {
  type: "PROGRESS";
  roundId: string;
  elapsedMs: number;
  currentLeader: number;
  positions: Array<{ ballId: number; place: number }>;
}
export interface RaceFinishedMessage extends BaseMessage {
  type: "RACE_FINISHED";
  roundId: string;
  finishedAt: number;
  result: { order: number[]; finishTimesMs: number[] };
  provablyFair: { seedReveal: string; fullSeed: string; verificationUrl?: string };
}
export interface CeremonyMessage extends BaseMessage {
  type: "WINNER_CEREMONY_STARTED" | "WINNER_CEREMONY_FINISHED";
  durationMs?: number;
}
export interface TelemetryMessage extends BaseMessage {
  type: "TELEMETRY";
  event: string;
  payload: Record<string, unknown>;
}
export type PlayerErrorCode =
  | "BACKEND_UNREACHABLE" | "RECORDING_CORRUPT" | "WEBGL_INIT_FAILED"
  | "PROTOCOL_VERSION_MISMATCH" | "INVALID_INIT" | "UNAUTHORIZED";
export interface ErrorMessage extends BaseMessage {
  type: "ERROR";
  code: PlayerErrorCode;
  message: string;
  recoverable: boolean;
  fatal: boolean;
}

export type PlayerToHost =
  | ReadyMessage | InitializedMessage | BettingPhaseMessage | RaceStartedMessage
  | ProgressMessage | RaceFinishedMessage | CeremonyMessage | TelemetryMessage | ErrorMessage;

export type ProtocolMessage = HostToPlayer | PlayerToHost;

// ---- guards ----------------------------------------------------------------

/** True for a plausibly-shaped, version-1.0 protocol message. */
export function isProtocolMessage(value: unknown): value is ProtocolMessage {
  return (
    typeof value === "object" && value !== null &&
    (value as BaseMessage).protocolVersion === PROTOCOL_VERSION &&
    typeof (value as BaseMessage).type === "string"
  );
}

/** Whether two protocol versions are compatible (same major; spec 03 §Версионирование). */
export function isCompatibleVersion(version: string): boolean {
  return version.split(".")[0] === PROTOCOL_VERSION.split(".")[0];
}
