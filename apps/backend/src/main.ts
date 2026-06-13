// Backend entrypoint: wire the in-memory stores with the demo content + pool,
// prime the round buffer, and listen. (D3: in-memory now; Postgres/Redis/S3 swap
// in behind the storage interfaces later.)

import { ALL_POOLS, buildFullRegistry } from "./content/catalog.js";
import { AuditLog } from "./audit/auditLog.js";
import { PgAuditLog } from "./audit/pgAuditLog.js";
import { RoundService } from "./rounds/roundService.js";
import { makeCourseProvider } from "./rounds/courseProvider.js";
import { OddsService } from "./odds/oddsService.js";
import { MemoryContentStore, MemoryRoundStore } from "./storage/memory.js";
import { createPersistence, persistenceConfigFromEnv } from "./storage/persistence.js";
import { PersistentRoundStore } from "./storage/persistentRoundStore.js";
import { MemoryBallDraftStore, PgBallDraftStore } from "./storage/ballDraftStore.js";
import { MemoryPoolRosterStore, PgPoolRosterStore, type PoolRosterStore } from "./storage/poolRosterStore.js";
import { createServer } from "./api/server.js";
import type { ContentStore } from "./storage/types.js";

/** Apply persisted per-pool roster overrides to the content store before priming the
 *  buffer, so generated rounds use the published-ball roster from the first round. */
async function applyRosters(content: ContentStore, rosters: PoolRosterStore): Promise<void> {
  for (const { poolId, balls } of await rosters.all()) {
    if (content.pool(poolId)) content.setPoolBalls(poolId, balls);
  }
}

// In production the backend also serves the built admin SPA (ADMIN_DIST) and the
// replay player (PLAYER_DIST, at /play) from the same origin. Built conditionally so
// exactOptionalPropertyTypes stays happy.
const serverOpts = (): { logger: true; adminDist?: string; playerDist?: string } => {
  const o: { logger: true; adminDist?: string; playerDist?: string } = { logger: true };
  if (process.env.ADMIN_DIST) o.adminDist = process.env.ADMIN_DIST;
  if (process.env.PLAYER_DIST) o.playerDist = process.env.PLAYER_DIST;
  return o;
};

export async function bootstrap() {
  const content = MemoryContentStore.from(buildFullRegistry(), ALL_POOLS);
  const rounds = new MemoryRoundStore();
  const audit = new AuditLog();
  // Auto-routing provider: a pool with start+finish segments is procedurally
  // generated per round; the demo pool (no roles) keeps its fixed hand-authored course.
  const service = new RoundService(content, rounds, audit, {
    bufferTarget: 5, courseFor: makeCourseProvider(content.registry()),
  });
  const odds = new OddsService(content);
  const ballDrafts = new MemoryBallDraftStore();
  const poolRosters = new MemoryPoolRosterStore();
  await applyRosters(content, poolRosters);
  // prime the buffer for every active pool.
  for (const pool of content.activePools()) await service.refill(pool.id);
  return { content, rounds, audit, service, odds, ballDrafts, poolRosters, app: createServer({ content, rounds, audit, service, odds, ballDrafts, poolRosters }, serverOpts()) };
}

/**
 * Persistence-backed bootstrap: when DATABASE_URL is set, rounds + audit live in
 * Postgres/Redis/S3 (D3); otherwise it falls back to the in-memory `bootstrap()`.
 * On a DB that already holds ready rounds it serves them instead of regenerating.
 */
export async function bootstrapPersistent() {
  const cfg = persistenceConfigFromEnv();
  if (!cfg) return bootstrap();

  const persistence = createPersistence(cfg);
  await persistence.migrate();
  const content = MemoryContentStore.from(buildFullRegistry(), ALL_POOLS);
  const rounds = new PersistentRoundStore(persistence);
  const audit = new PgAuditLog(persistence.pg);
  const service = new RoundService(content, rounds, audit, {
    bufferTarget: 5, courseFor: makeCourseProvider(content.registry()),
  });
  const odds = new OddsService(content);
  const ballDrafts = new PgBallDraftStore(persistence.pg);
  const poolRosters = new PgPoolRosterStore(persistence.pg);
  await applyRosters(content, poolRosters);
  // Top up only pools whose buffer is empty (don't regenerate over persisted rounds).
  for (const pool of content.activePools()) {
    if ((await rounds.readyCount(pool.id)) === 0) await service.refill(pool.id);
  }
  return { content, rounds, audit, service, odds, persistence, ballDrafts, poolRosters, app: createServer({ content, rounds, audit, service, odds, ballDrafts, poolRosters }, serverOpts()) };
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  bootstrapPersistent().then(({ app }) => {
    const port = Number(process.env.PORT ?? 4318);
    return app.listen({ port, host: "0.0.0.0" }).then(
      (addr) => app.log.info(`marbles2d backend listening on ${addr}`),
      (err) => { app.log.error(err); process.exit(1); },
    );
  }).catch((err) => { console.error(err); process.exit(1); });
}
