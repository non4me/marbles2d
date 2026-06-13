// In-browser segment validator (spec 08 "key feature"). Runs the SAME core
// validator the backend/CI use, in a Web Worker so the UI never blocks. The
// designer gets completion-rate / out-distribution / duration immediately.

import { validateSegmentDistribution, DEMO_OBSTACLES, type ContentRegistry, type TrackSegment } from "@marbles-race/core";

interface Req { segment: TrackSegment; simulations: number }

self.onmessage = (e: MessageEvent<Req>) => {
  const { segment, simulations } = e.data;
  // The validator only needs to resolve the segment's obstacle refs.
  const obs = new Map(DEMO_OBSTACLES.map((o) => [o.id, o]));
  const registry: ContentRegistry = {
    segment: () => undefined,
    ball: () => undefined,
    obstacle: (id) => obs.get(id),
  };
  try {
    const t0 = performance.now();
    const result = validateSegmentDistribution(segment, registry, { simulations });
    self.postMessage({ ok: true, result, ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ ok: false, error: (err as Error).message });
  }
};
