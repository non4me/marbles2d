// In-browser ball-def validator: runs the SAME core `validateBallDef` the backend
// (POST /admin/balls) and CI use, in a Web Worker. Enforces ADR-004 (physicsOverride
// must be null), exactly-one-base-layer, and the license compliance gate.

import { validateBallDef, type BallDef } from "@marbles-race/core";

self.onmessage = (e: MessageEvent<BallDef>) => {
  try {
    const t0 = performance.now();
    const result = validateBallDef(e.data);
    self.postMessage({ ok: true, result, ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ ok: false, error: (err as Error).message });
  }
};
