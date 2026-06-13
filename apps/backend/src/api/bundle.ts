// The replay bundle a player loads: course geometry + the Recording + per-ball display
// colours and the full authored layer stacks (so the marble draws its REAL design, not a
// flat disc — msg 2526). Shared by the admin surface (/admin/rounds/:id/bundle) and the
// public /v1 surface (/v1/rounds/:id/bundle, used by embedded players + the investor demo).
// The seed stays withheld until the round is revealed — so a public bundle of an unrevealed
// round can't be used to predict it; once revealed, the player can verify commitment↔seed.

import { recordingHash, type BallDef } from "@marbles-race/core";
import { buildFullRegistry } from "../content/catalog.js";
import { MemoryBallDraftStore, type BallDraftStore } from "../storage/ballDraftStore.js";
import type { ServerDeps } from "./deps.js";
import type { Round } from "../storage/types.js";

const registry = buildFullRegistry();

/** A representative display colour for a ball-def, from its layers (pattern fill → any
 *  tinted non-base layer → base). */
export const colorOfDef = (def: BallDef | undefined): string => {
  if (!def) return "#cccccc";
  const pattern = def.layers.find((l) => l.type === "pattern" && l.tint);
  const tinted = def.layers.find((l) => l.type !== "base" && l.tint);
  const base = def.layers.find((l) => l.type === "base");
  return pattern?.tint ?? tinted?.tint ?? base?.tint ?? "#cccccc";
};

export async function buildReplayBundle(deps: ServerDeps, round: Round): Promise<unknown> {
  const drafts: BallDraftStore = deps.ballDrafts ?? new MemoryBallDraftStore();
  // resolve authored (published) balls too, not just fixtures, so a custom skin renders.
  const resolveBallDef = async (id: string): Promise<BallDef | undefined> => (await drafts.get(id)) ?? registry.ball(id);

  const r = round.recording;
  const durationMs = r.result.finishTimesMs[r.result.finishTimesMs.length - 1] ?? 0;
  const ballColors: Record<string, string> = {};
  const ballDesigns: Record<string, { name: string; layers: BallDef["layers"]; trail?: { tint: string; density: number } }> = {};
  for (const b of r.balls) {
    if (ballColors[b.ballDef]) continue;
    const def = await resolveBallDef(b.ballDef);
    ballColors[b.ballDef] = colorOfDef(def);
    if (def) {
      ballDesigns[b.ballDef] = { name: def.name, layers: def.layers };
      if (def.trail) ballDesigns[b.ballDef]!.trail = { tint: def.trail.tint, density: def.trail.density };
    }
  }
  return {
    schema: "marbles2d/replay-bundle/v1",
    course: deps.service.courseForRound(round),
    recording: r,
    ballColors,
    ballDesigns,
    derived: { winner: r.result.order[0], durationMs, recordingHash: recordingHash(r) },
  };
}
