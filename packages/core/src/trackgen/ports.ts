// Port compatibility (spec 07 §"Compatibility check"). Two segments may be joined
// only if the upstream OUT port and the downstream IN port agree physically: the
// channel width is close, their admissible-speed envelopes overlap, and the ports
// face the same way (a ball leaving downward must enter a port that accepts a
// downward arrival). Pure geometry/arithmetic — only +,-,*,abs,min,max — so it is
// trivially deterministic.

import type { SegmentPort } from "../content/types.js";

export interface CompatibilityConfig {
  /** Max allowed |outWidth − inWidth| (px). */
  maxWidthDiff: number;
  /** Min dot(outDir, inDir): 1 = identical heading, 0 = perpendicular. */
  minDirectionDot: number;
}

export const DEFAULT_COMPATIBILITY: CompatibilityConfig = { maxWidthDiff: 80, minDirectionDot: 0.5 };

/** True when an upstream out-port can legally connect to a downstream in-port. */
export function isCompatible(
  outPort: SegmentPort,
  inPort: SegmentPort,
  cfg: CompatibilityConfig = DEFAULT_COMPATIBILITY,
): boolean {
  // 1. Channel width must be close (otherwise balls spill or pinch at the seam).
  if (Math.abs(outPort.width - inPort.width) > cfg.maxWidthDiff) return false;

  // 2. Velocity envelopes must actually overlap (a non-empty intersection).
  const velMin = Math.max(outPort.velocityEnvelope.min, inPort.velocityEnvelope.min);
  const velMax = Math.min(outPort.velocityEnvelope.max, inPort.velocityEnvelope.max);
  if (velMin >= velMax) return false;

  // 3. Headings must be aligned (dot product over the threshold).
  const dot = outPort.direction.x * inPort.direction.x + outPort.direction.y * inPort.direction.y;
  if (dot < cfg.minDirectionDot) return false;

  return true;
}
