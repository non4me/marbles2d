// Shared server dependency bundle. Lives in its own module so both the core
// server (createServer) and the route groups (admin) can import the type without a
// server↔admin import cycle.

import type { AuditSink } from "../audit/auditLog.js";
import type { RoundService } from "../rounds/roundService.js";
import type { OddsService } from "../odds/oddsService.js";
import type { ContentStore, RoundStore } from "../storage/types.js";
import type { BallDraftStore } from "../storage/ballDraftStore.js";
import type { PoolRosterStore } from "../storage/poolRosterStore.js";

export interface ServerDeps {
  content: ContentStore;
  rounds: RoundStore;
  audit: AuditSink;
  service: RoundService;
  odds: OddsService;
  /** Optional: where the ball editor persists authored drafts. Falls back to an
   *  in-memory store (ephemeral) when absent — mirrors how storage degrades w/o a DB. */
  ballDrafts?: BallDraftStore;
  /** Optional: per-pool race-roster overrides (which published balls race). Falls back
   *  to an in-memory store when absent. */
  poolRosters?: PoolRosterStore;
}
