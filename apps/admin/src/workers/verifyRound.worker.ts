// In-browser provably-fair verifier (spec 08 module 6, spec 06). Re-runs the
// open-source verifier — re-derive the race from the revealed seed + course and
// assert byte-identical recordingHash — entirely client-side, in a Web Worker.

import { verifyRound } from "@marbles-race/verifier";
import type { CourseDesc, Recording } from "@marbles-race/core";

interface Req { course: CourseDesc; recording: Recording }

self.onmessage = (e: MessageEvent<Req>) => {
  try {
    const result = verifyRound(e.data.course, e.data.recording);
    self.postMessage({ ok: true, result });
  } catch (err) {
    self.postMessage({ ok: false, error: (err as Error).message });
  }
};
