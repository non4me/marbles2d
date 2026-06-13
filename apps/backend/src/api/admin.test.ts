// The admin API surface (spec 08), driven via inject: catalog reads, a pool
// test-validation (trackgen + fairness), round search/detail, and the audit log
// with CSV export. Built over the in-memory stores with both catalog pools primed.

import { describe, it, expect, beforeAll } from "vitest";
import { AuditLog } from "../audit/auditLog.js";
import { SeedChain } from "../provablyFair/seedChain.js";
import { MemoryContentStore, MemoryRoundStore } from "../storage/memory.js";
import { RoundService } from "../rounds/roundService.js";
import { makeCourseProvider } from "../rounds/courseProvider.js";
import { OddsService } from "../odds/oddsService.js";
import { createServer } from "./server.js";
import { ALL_POOLS, buildFullRegistry } from "../content/catalog.js";

const TIP = new Uint8Array(32).map((_, i) => (i * 19 + 3) & 0xff);
const GEN = "cp_generated_2026q2";

describe("admin API", () => {
  let app: ReturnType<typeof createServer>;
  beforeAll(async () => {
    const content = MemoryContentStore.from(buildFullRegistry(), ALL_POOLS);
    const rounds = new MemoryRoundStore();
    const audit = new AuditLog();
    const service = new RoundService(content, rounds, audit, {
      bufferTarget: 2, clock: () => "2026-06-07T12:00:00.000Z",
      seedChainFor: () => new SeedChain(16, TIP), courseFor: makeCourseProvider(content.registry()),
    });
    const odds = new OddsService(content, { runs: 20 });
    for (const p of content.activePools()) await service.refill(p.id);
    app = createServer({ content, rounds, audit, service, odds });
    await app.ready();
  });

  it("GET /admin/overview summarises pools, content, rounds and the audit chain", async () => {
    const body = (await app.inject({ method: "GET", url: "/admin/overview" })).json();
    expect(body.pools.length).toBe(2);
    expect(body.content.segments).toBeGreaterThanOrEqual(6);
    expect(body.rounds.total).toBeGreaterThan(0);
    expect(body.audit.intact).toBe(true);
  });

  it("GET /admin/segments lists cards incl. the start segment with its role", async () => {
    const body = (await app.inject({ method: "GET", url: "/admin/segments" })).json();
    const start = body.segments.find((s: { id: string }) => s.id === "seg_start_fan");
    expect(start).toMatchObject({ role: "start", status: "published" });
    expect(start.colliderCount).toBeGreaterThan(0);
  });

  it("GET /admin/pools/:id/validate generates a track + reports fairness + odds", async () => {
    const body = (await app.inject({ method: "GET", url: `/admin/pools/${GEN}/validate?runs=12` })).json();
    expect(body.generated).toBe(true);
    expect(body.segmentIds.length).toBeGreaterThanOrEqual(5);
    expect(body.fairness.flowRate).toBe(1); // the generated track flows
    expect(body.odds.winner).toHaveLength(8);
    expect(body.odds.rtp).toBeCloseTo(0.96, 5);
    expect(body.odds.maxMultiplier).toBe(50);
  });

  it("GET /admin/rounds + /admin/rounds/:id expose round search + detail", async () => {
    const list = (await app.inject({ method: "GET", url: `/admin/rounds?poolId=${GEN}` })).json();
    expect(list.rounds.length).toBeGreaterThan(0);
    const first = list.rounds[0];
    expect(first.courseId).toMatch(/^gen:/);
    const detail = (await app.inject({ method: "GET", url: `/admin/rounds/${first.roundId}` })).json();
    expect(detail.provablyFair.commitment).toMatch(/^sha256:/);
    expect(detail.result.order).toHaveLength(8);
  });

  it("GET /admin/audit + export.csv expose the chain", async () => {
    const body = (await app.inject({ method: "GET", url: "/admin/audit?type=round_generated&limit=5" })).json();
    expect(body.intact).toBe(true);
    expect(body.entries.every((e: { type: string }) => e.type === "round_generated")).toBe(true);
    const csv = await app.inject({ method: "GET", url: "/admin/audit/export.csv" });
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body.split("\n")[0]).toBe("seq,at,type,prevHash,hash,data");
  });

  // ---- ball editor (module 3): catalog + validated draft persistence ----
  it("GET /admin/balls lists the fixture catalog + /:id returns the full def", async () => {
    const body = (await app.inject({ method: "GET", url: "/admin/balls" })).json();
    expect(body.balls.length).toBeGreaterThanOrEqual(8);
    expect(body.balls.every((b: { source: string }) => b.source === "fixture")).toBe(true);
    const full = (await app.inject({ method: "GET", url: `/admin/balls/${body.balls[0].id}` })).json();
    expect(full.physicsOverride).toBeNull();
    expect(full.layers.length).toBeGreaterThanOrEqual(1);
  });

  it("POST /admin/balls rejects a ball that violates ADR-004 (physicsOverride must be null)", async () => {
    const base = (await app.inject({ method: "GET", url: "/admin/balls" })).json().balls[0];
    const full = (await app.inject({ method: "GET", url: `/admin/balls/${base.id}` })).json();
    const bad = { ...full, id: "ball_bad_test", physicsOverride: { mass: 2 } };
    const res = await app.inject({ method: "POST", url: "/admin/balls", payload: bad });
    expect(res.statusCode).toBe(422);
    expect(res.json().issues.some((i: { path: string }) => i.path === "physicsOverride")).toBe(true);
  });

  it("POST /admin/balls saves a valid draft → overlays the catalog → fetchable → deletable", async () => {
    const base = (await app.inject({ method: "GET", url: "/admin/balls" })).json().balls[0];
    const full = (await app.inject({ method: "GET", url: `/admin/balls/${base.id}` })).json();
    const draft = { ...full, id: "ball_custom_test", name: "Custom Test", status: "published" };

    const post = await app.inject({ method: "POST", url: "/admin/balls", payload: draft });
    expect(post.statusCode).toBe(200);
    expect(post.json().ball.status).toBe("draft"); // server forces draft

    const card = (await app.inject({ method: "GET", url: "/admin/balls" })).json().balls.find((b: { id: string }) => b.id === "ball_custom_test");
    expect(card.source).toBe("draft");

    const got = (await app.inject({ method: "GET", url: "/admin/balls/ball_custom_test" })).json();
    expect(got.name).toBe("Custom Test");

    expect((await app.inject({ method: "DELETE", url: "/admin/balls/ball_custom_test" })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: "/admin/balls/ball_custom_test" })).statusCode).toBe(404);
  });

  it("publish makes a ball eligible for a pool roster; disable removes it (msgs 2549/2551)", async () => {
    const firstId = (await app.inject({ method: "GET", url: "/admin/balls" })).json().balls[0].id;
    const full = (await app.inject({ method: "GET", url: `/admin/balls/${firstId}` })).json();
    await app.inject({ method: "POST", url: "/admin/balls", payload: { ...full, id: "ball_pub_test", name: "Pub Test" } });

    const eligibleIds = async (): Promise<string[]> =>
      (await app.inject({ method: "GET", url: `/admin/pools/${GEN}/roster` })).json().eligible
        .filter((e: { source: string }) => e.source === "published").map((e: { id: string }) => e.id);

    expect(await eligibleIds()).not.toContain("ball_pub_test"); // a bare draft isn't eligible
    expect((await app.inject({ method: "POST", url: "/admin/balls/ball_pub_test/publish" })).statusCode).toBe(200);
    expect(await eligibleIds()).toContain("ball_pub_test"); // published → eligible
    await app.inject({ method: "POST", url: "/admin/balls/ball_pub_test/disable" });
    expect(await eligibleIds()).not.toContain("ball_pub_test"); // disabled → dropped
  });

  it("PUT /admin/pools/:id/roster validates length + published-only (cosmetic, fairness-safe)", async () => {
    const fixtures = (await app.inject({ method: "GET", url: `/admin/pools/${GEN}/roster` })).json().roster as string[];
    expect((await app.inject({ method: "PUT", url: `/admin/pools/${GEN}/roster`, payload: { balls: fixtures.slice(0, 3) } })).statusCode).toBe(400); // wrong length
    const bad = [...fixtures]; bad[0] = "ball_not_a_thing";
    expect((await app.inject({ method: "PUT", url: `/admin/pools/${GEN}/roster`, payload: { balls: bad } })).statusCode).toBe(422); // unknown / unpublished id
  });
});
