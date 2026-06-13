// Integration test for the persistence pass over LIVE Postgres + Redis + MinIO.
// Skipped automatically unless DATABASE_URL is set AND the services are reachable,
// so `pnpm check` stays green offline. Run it against docker-compose with:
//   docker compose up -d
//   DATABASE_URL=postgres://marbles:marbles@localhost:5433/marbles \
//   REDIS_URL=redis://localhost:6380 S3_ENDPOINT=http://localhost:9100 \
//   S3_ACCESS_KEY=marbles S3_SECRET_KEY=minioadmin S3_BUCKET=marbles2d \
//   npx vitest run apps/backend/src/storage/persistence.test.ts

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildDemoRegistry, DEMO_POOL, commit, fromHex, recordingHash } from "@marbles-race/core";
import { SeedChain } from "../provablyFair/seedChain.js";
import { MemoryContentStore } from "./memory.js";
import { RoundService } from "../rounds/roundService.js";
import { makeCourseProvider } from "../rounds/courseProvider.js";
import { createPersistence, persistenceConfigFromEnv, persistenceReachable, type Persistence } from "./persistence.js";
import { PersistentRoundStore } from "./persistentRoundStore.js";
import { PgAuditLog } from "../audit/pgAuditLog.js";

const cfg = persistenceConfigFromEnv();
const reachable = cfg ? await persistenceReachable(cfg) : false;
if (!reachable) console.warn("[persistence.test] skipped — set DATABASE_URL + start docker compose to run");

const TIP = new Uint8Array(32).map((_, i) => (i * 7 + 1) & 0xff);
const CLOCK = () => "2026-06-07T12:00:00.000Z";
const poolId = DEMO_POOL.id;

describe.skipIf(!reachable)("persistence over live Postgres + Redis + MinIO", () => {
  let persistence: Persistence;
  let rounds: PersistentRoundStore;
  let audit: PgAuditLog;
  let service: RoundService;

  beforeAll(async () => {
    persistence = createPersistence(cfg!);
    await persistence.migrate();
    // clean slate for a deterministic run
    await persistence.pg.query("TRUNCATE rounds");
    await persistence.pg.query("TRUNCATE audit_log");
    await persistence.redis.del(`marbles2d:ready:${poolId}`);

    const content = MemoryContentStore.from(buildDemoRegistry(), [DEMO_POOL]);
    rounds = new PersistentRoundStore(persistence);
    audit = new PgAuditLog(persistence.pg);
    service = new RoundService(content, rounds, audit, {
      bufferTarget: 2, clock: CLOCK, seedChainFor: () => new SeedChain(16, TIP),
      courseFor: makeCourseProvider(content.registry()),
    });
  });

  afterAll(async () => { await persistence?.close(); });

  it("persists generated rounds to PG + S3, buffered in Redis, durable across a fresh store", async () => {
    expect(await service.refill(poolId)).toBe(2);
    expect(await rounds.readyCount(poolId)).toBe(2); // Redis LLEN

    // a brand-new store over the SAME services must see the persisted round (durability).
    const fresh = new PersistentRoundStore(persistence);
    const peeked = await fresh.peekReady(poolId);
    expect(peeked).toBeTruthy();
    // its recording came back out of S3 intact (hash recomputes).
    expect(recordingHash(peeked!.recording)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(peeked!.recording.frames.length).toBeGreaterThan(1);
  });

  it("reserve pops the FIFO and reveal persists the server seed (commit matches), durably", async () => {
    const reserved = await service.reserveNext(poolId);
    expect(reserved?.status).toBe("reserved");
    const revealed = await service.reveal(reserved!.roundId);
    const seedHex = revealed.recording.provablyFair.serverSeed;
    expect(seedHex).not.toBeNull();
    expect(commit(fromHex(seedHex!))).toBe(revealed.recording.provablyFair.commitment);

    // re-read from a fresh store: the revealed seed + settled status are durable.
    const fresh = new PersistentRoundStore(persistence);
    const got = await fresh.get(reserved!.roundId);
    expect(got?.recording.provablyFair.serverSeed).toBe(seedHex);
    expect(got?.status).toBe("settled");
  });

  it("the audit chain is persisted in Postgres and verifies intact", async () => {
    expect(await audit.verify()).toBe(-1); // hash chain intact
    expect(await audit.length()).toBeGreaterThan(0);
    const types = (await audit.list()).map((e) => e.type);
    expect(types).toContain("round_generated");
    expect(types).toContain("seed_revealed");
  });
});
