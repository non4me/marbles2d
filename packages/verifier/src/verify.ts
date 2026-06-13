// The provably-fair verifier (spec 06). Re-derives a published round from its
// PUBLIC inputs — course geometry + the revealed server seed + clientSeed + nonce —
// by re-running the same @marbles-race/core simulator, then asserts the canonical
// recordingHash is byte-identical. If it matches, the operator could not have
// produced any other race for that seed; if it doesn't, something was altered.
//
// What it proves is REPRODUCIBILITY, not correctness: a bug shared by the producing
// and verifying engine can't be caught by a third engine that shares it (spec 06
// "Attack 6"). So it ALSO pins coreVersion — a verifier on a different core build
// must refuse rather than pretend.

import {
  simulateRound,
  recordingHash,
  courseHash,
  commit,
  fromHex,
  SIMULATOR_VERSION,
  type CourseDesc,
  type Recording,
} from "@marbles-race/core";

export interface VerifyCheck {
  name: string;
  ok: boolean;
  detail?: string;
}
export interface VerifyResult {
  ok: boolean;
  checks: VerifyCheck[];
}

/** A self-contained replay bundle: the course geometry + the (revealed) recording. */
export interface ReplayBundle {
  course: CourseDesc;
  recording: Recording;
}

/**
 * Verify a revealed round. The recording must carry its revealed server seed
 * (post-reveal); every check must pass for `ok` to be true.
 */
export function verifyRound(course: CourseDesc, recording: Recording): VerifyResult {
  const checks: VerifyCheck[] = [];
  const add = (name: string, ok: boolean, detail?: string): boolean => {
    checks.push(detail === undefined ? { name, ok } : { name, ok, detail });
    return ok;
  };

  // 0. the engine build must match, or we cannot claim reproduction.
  const versionOk = add(
    "coreVersion matches verifier",
    recording.coreVersion === SIMULATOR_VERSION,
    `recording=${recording.coreVersion} verifier=${SIMULATOR_VERSION}`,
  );

  // 1. the server seed must be revealed before anything is checkable.
  const seedHex = recording.provablyFair.serverSeed;
  const revealed = add("server seed revealed", seedHex !== null);
  if (!revealed) return { ok: false, checks };
  const serverSeed = fromHex(seedHex!);

  // 2. the revealed seed must hash to the pre-published commitment.
  add(
    "commitment binds the revealed seed",
    commit(serverSeed) === recording.provablyFair.commitment,
    recording.provablyFair.commitment,
  );

  // 3. the provided course must be the exact geometry the recording pinned.
  add("course hash matches recording", courseHash(course) === recording.course.hash, recording.course.hash);

  // 4. the decisive check: re-run the simulator and compare canonical bytes.
  const expectedHash = recordingHash(recording);
  let reproducedHash = "<not run>";
  if (versionOk) {
    const rerun = simulateRound({
      roundId: recording.roundId,
      poolId: recording.poolId,
      course,
      balls: recording.balls,
      seed: { serverSeed, clientSeed: recording.provablyFair.clientSeed, nonce: recording.provablyFair.nonce },
      constants: recording.constants,
      revealSeed: true,
    });
    reproducedHash = recordingHash(rerun);
  }
  add("recordingHash reproduces", reproducedHash === expectedHash, `expected ${expectedHash}, got ${reproducedHash}`);

  return { ok: checks.every((c) => c.ok), checks };
}

/** Verify a replay bundle (course + recording). */
export const verifyBundle = (bundle: ReplayBundle): VerifyResult => verifyRound(bundle.course, bundle.recording);
