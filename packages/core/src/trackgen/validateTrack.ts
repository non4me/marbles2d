// Integrative track validator (spec 07 §"Валидатор треков"). Where the segment
// validator checks one segment in isolation, this checks an ASSEMBLED course with
// the real field of balls: every ball finishes inside the time bound, the winner
// genuinely depends on the start (no single ball wins regardless of seed), the
// positional bias is within an acceptable band, and the average duration lands near
// the pool target. It is run at ROUND-generation time, not content-assembly time.
//
// It reuses the fairness probe (the same simulateRound the audit uses), so a
// "passed" verdict means the real engine produced a fair, flowing race.

import { fairnessReport, type FairnessReport } from "../analysis/fairness.js";
import type { BallSpawnInfo, CourseDesc, PhysicsConstants } from "../schemas/types.js";
import type { DistributionParams } from "../analysis/fairness.js";

export interface TrackValidatorOptions {
  runs: number;
  serverSeed: Uint8Array;
  clientSeed: string;
  startNonce?: number;
  constants?: PhysicsConstants;
  /** Worst-ball win-share ÷ fair share must not exceed this (default 2.5; looser than the content gate). */
  maxBiasIndex?: number;
  /** Fraction of rounds in which every ball finished naturally (default 0.999). */
  minFlowRate?: number;
  /** If set, the mean race duration must fall within ± variance of this. */
  targetDurationMs?: number;
  durationVarianceMs?: number;
}

export interface TrackValidation {
  passed: boolean;
  report: FairnessReport;
  flowOk: boolean;
  everyBallWins: boolean;
  biasOk: boolean;
  durationOk: boolean;
  reasons: string[];
}

/** Validate an assembled course over `runs` seeds. */
export function validateTrack(
  course: CourseDesc,
  balls: BallSpawnInfo[],
  opts: TrackValidatorOptions,
): TrackValidation {
  const params: DistributionParams = {
    course, balls, serverSeed: opts.serverSeed, clientSeed: opts.clientSeed, runs: opts.runs,
  };
  if (opts.startNonce !== undefined) params.startNonce = opts.startNonce;
  if (opts.constants !== undefined) params.constants = opts.constants;
  const report = fairnessReport(params);

  const flowOk = report.flowRate >= (opts.minFlowRate ?? 0.999);
  const everyBallWins = report.everyBallWins;
  const biasOk = report.biasIndex <= (opts.maxBiasIndex ?? 2.5);
  let durationOk = true;
  if (opts.targetDurationMs != null) {
    const variance = opts.durationVarianceMs ?? opts.targetDurationMs * 0.5;
    durationOk = Math.abs(report.avgDurationMs - opts.targetDurationMs) <= variance;
  }

  const reasons: string[] = [];
  if (!flowOk) reasons.push(`flow ${report.flowRate.toFixed(3)} below floor — balls are stalling`);
  if (!everyBallWins) reasons.push("a ball never wins — the result barely depends on the start");
  if (!biasOk) reasons.push(`biasIndex ${report.biasIndex.toFixed(2)}× exceeds the ${(opts.maxBiasIndex ?? 2.5).toFixed(1)}× cap`);
  if (!durationOk) reasons.push(`mean duration ${report.avgDurationMs.toFixed(0)}ms is outside the target window`);

  return { passed: flowOk && everyBallWins && biasOk && durationOk, report, flowOk, everyBallWins, biasOk, durationOk, reasons };
}
