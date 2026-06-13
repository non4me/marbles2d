// Admin API (spec 08). A read-mostly surface the admin SPA consumes: content
// catalog (segments/balls/obstacles/pools), a pool test-validation (trackgen +
// fairness), round search + detail (for the replay system), and the audit log with
// CSV export. Content editing/publishing is a later pass — MVP content is fixtures
// (D2) — so these are catalog + operate endpoints, not CRUD.

import type { FastifyInstance } from "fastify";
import {
  buildDemoCourse, buildOddsBook, deriveTrackgenSeed, fromHex, generateTrack, validateTrack, validateBallDef,
  DEFAULT_PRICING, type BallDef, type BallSpawnInfo, type ContentPool, type CourseDesc,
} from "@marbles-race/core";
import type { ServerDeps } from "./deps.js";
import { MemoryBallDraftStore, type BallDraftStore } from "../storage/ballDraftStore.js";
import { MemoryPoolRosterStore, type PoolRosterStore } from "../storage/poolRosterStore.js";
import { ALL_BALLS, ALL_OBSTACLES, ALL_POOLS, ALL_SEGMENTS, buildFullRegistry } from "../content/catalog.js";
import { buildReplayBundle, colorOfDef } from "./bundle.js";

const registry = buildFullRegistry();

/** Compact list-card for a ball (catalog view). `source` distinguishes a published
 *  fixture from an editable authored draft; the editor overlays drafts on fixtures. */
const ballCard = (b: BallDef, source: "fixture" | "draft") => ({
  id: b.id, name: b.name, version: b.version, status: b.status,
  collection: b.collection ?? null, license: b.metadata.license,
  tags: b.metadata.tags ?? [],
  layers: b.layers.length, baseTint: b.layers.find((l) => l.type === "base")?.tint ?? null,
  source, editable: source === "draft",
});

/** True when a pool is procedurally generated (has start + finish segments). */
const isGeneratablePool = (pool: ContentPool): boolean =>
  pool.segments.some((r) => registry.segment(r.id)?.tags.role === "start") &&
  pool.segments.some((r) => registry.segment(r.id)?.tags.role === "finish");

/** Regenerate the exact course a round ran on (deterministic from its seed). */
const courseForRound = (poolId: string, serverSeedHex: string, clientSeed: string, nonce: number): CourseDesc => {
  const pool = ALL_POOLS.find((p) => p.id === poolId);
  if (pool && isGeneratablePool(pool)) {
    return generateTrack({ seed: deriveTrackgenSeed(fromHex(serverSeedHex), clientSeed, nonce), pool, registry }).course;
  }
  return buildDemoCourse();
};

/** Compact list-card shape for a segment (catalog view). */
const segmentCard = (s: (typeof ALL_SEGMENTS)[number]) => ({
  id: s.id, name: s.name, version: s.version, status: s.status,
  role: s.tags.role ?? "middle", chaosLevel: s.tags.chaosLevel, difficulty: s.tags.difficulty,
  durationEstimateMs: s.tags.durationEstimateMs, themes: s.tags.themes,
  obstacleCount: s.obstacles.length, colliderCount: s.geometry.staticColliders.length,
  validated: !!s.validation?.passed,
});

export function registerAdmin(app: FastifyInstance, deps: ServerDeps): void {
  // ---- Dashboard overview (module 1) ----
  app.get("/admin/overview", async () => {
    const pools = ALL_POOLS;
    const rounds = await deps.rounds.list();
    const byStatus = rounds.reduce<Record<string, number>>((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
    return {
      pools: pools.map((p) => ({ id: p.id, name: p.name, status: p.status, ballCount: p.ballCount, segments: p.segments.length })),
      content: { segments: ALL_SEGMENTS.length, balls: ALL_BALLS.length, obstacles: ALL_OBSTACLES.length, drafts: ALL_SEGMENTS.filter((s) => s.status === "draft").length },
      rounds: { total: rounds.length, byStatus },
      audit: { length: await deps.audit.length(), intact: (await deps.audit.verify()) === -1 },
    };
  });

  // ---- Content catalog (modules 2/3/4) ----
  app.get("/admin/segments", async () => ({ segments: ALL_SEGMENTS.map(segmentCard) }));
  app.get<{ Params: { id: string } }>("/admin/segments/:id", async (req, reply) => {
    const seg = ALL_SEGMENTS.find((s) => s.id === req.params.id);
    return seg ?? reply.code(404).send({ error: "unknown segment" });
  });
  // Ball editor (module 3). Catalog overlays authored DRAFTS on the published
  // fixtures; a draft persists via POST and can be deleted. `drafts` falls back to
  // an ephemeral in-memory store when no DB-backed one is wired (tests / no DATABASE_URL).
  const drafts: BallDraftStore = deps.ballDrafts ?? new MemoryBallDraftStore();
  const rosters: PoolRosterStore = deps.poolRosters ?? new MemoryPoolRosterStore();

  app.get("/admin/balls", async () => {
    const draftList = await drafts.list();
    const draftIds = new Set(draftList.map((d) => d.id));
    // fixtures first (skip any shadowed by a same-id draft), then the authored balls.
    const cards = [
      ...ALL_BALLS.filter((b) => !draftIds.has(b.id)).map((b) => ballCard(b, "fixture")),
      ...draftList.map((b) => ballCard(b, "draft")),
    ];
    return { balls: cards };
  });

  app.get<{ Params: { id: string } }>("/admin/balls/:id", async (req, reply) => {
    const draft = await drafts.get(req.params.id);
    if (draft) return draft;
    const fixture = ALL_BALLS.find((b) => b.id === req.params.id);
    return fixture ?? reply.code(404).send({ error: "unknown ball" });
  });

  // Save (create/update) an authored ball draft. Server-side validation enforces the
  // same invariants the in-browser editor shows — incl. ADR-004 (physicsOverride=null).
  app.post<{ Body: BallDef }>("/admin/balls", async (req, reply) => {
    const def = req.body;
    if (!def || typeof def.id !== "string" || def.id.trim().length === 0) {
      return reply.code(400).send({ error: "ball id is required" });
    }
    // Authored drafts are always status:draft; stamp createdAt if the client omitted it.
    const candidate: BallDef = { ...def, status: "draft", createdAt: def.createdAt || new Date().toISOString() };
    const v = validateBallDef(candidate);
    if (!v.ok) return reply.code(422).send({ error: "validation failed", issues: v.errors });
    await drafts.put(candidate);
    return { ok: true, ball: await drafts.get(candidate.id) };
  });

  app.delete<{ Params: { id: string } }>("/admin/balls/:id", async (req, reply) => {
    const removed = await drafts.remove(req.params.id);
    if (!removed) return reply.code(404).send({ error: "no draft with that id (published fixtures can't be deleted)" });
    return { ok: true, id: req.params.id };
  });

  // Publish an authored draft → it becomes a first-class "published" ball, eligible to be
  // assigned into a pool's race roster (msg 2549). Re-validated (ADR-004 etc.) before promotion.
  app.post<{ Params: { id: string } }>("/admin/balls/:id/publish", async (req, reply) => {
    const draft = await drafts.get(req.params.id);
    if (!draft) return reply.code(404).send({ error: "no draft with that id (only authored balls can be published)" });
    const v = validateBallDef(draft);
    if (!v.ok) return reply.code(422).send({ error: "validation failed", issues: v.errors });
    const published: BallDef = { ...draft, status: "published" };
    await drafts.put(published);
    await deps.audit.append("content_published", { kind: "ball", id: draft.id, name: draft.name }, new Date().toISOString());
    return { ok: true, ball: await drafts.get(draft.id) };
  });

  // Revert a published ball back to draft (removes it from eligibility; pools already
  // racing it keep racing it until their roster is re-edited).
  app.post<{ Params: { id: string } }>("/admin/balls/:id/unpublish", async (req, reply) => {
    const ball = await drafts.get(req.params.id);
    if (!ball) return reply.code(404).send({ error: "no authored ball with that id" });
    await drafts.put({ ...ball, status: "draft" });
    return { ok: true, ball: await drafts.get(req.params.id) };
  });

  // Disable an authored ball (msg 2551): status → archived. It drops out of roster
  // eligibility and won't be offered for new races (a pool already racing it keeps it
  // until its roster is re-edited). Re-enable via /publish.
  app.post<{ Params: { id: string } }>("/admin/balls/:id/disable", async (req, reply) => {
    const ball = await drafts.get(req.params.id);
    if (!ball) return reply.code(404).send({ error: "no authored ball with that id" });
    await drafts.put({ ...ball, status: "archived" });
    return { ok: true, ball: await drafts.get(req.params.id) };
  });

  app.get("/admin/obstacles", async () => ({
    obstacles: ALL_OBSTACLES.map((o) => ({ id: o.id, name: o.name, type: o.type, version: o.version, status: o.status, kind: o.physics.kind })),
  }));

  // ---- Content pools (module 5) ----
  app.get("/admin/pools", async () => ({
    pools: await Promise.all(ALL_POOLS.map(async (p) => ({
      id: p.id, name: p.name, status: p.status, ballCount: p.ballCount,
      segments: p.segments.map((s) => s.id), balls: p.balls.length,
      trackGenerationConfig: p.trackGenerationConfig,
      ready: await deps.rounds.readyCount(p.id),
    }))),
  }));

  // Test-validate a pool: generate a track from a sample seed + run the fairness probe.
  app.get<{ Params: { id: string }; Querystring: { runs?: string } }>("/admin/pools/:id/validate", async (req, reply) => {
    const pool = ALL_POOLS.find((p) => p.id === req.params.id);
    if (!pool) return reply.code(404).send({ error: "unknown pool" });
    const runs = Math.min(120, Math.max(8, Number(req.query.runs ?? 40)));
    const sampleSeed = new Uint8Array(32).map((_, i) => (i * 5 + 2) & 0xff);
    const clientSeed = `pool:${pool.id}:validate`;
    const balls: BallSpawnInfo[] = pool.balls.slice(0, pool.ballCount).map((ballDef, id) => ({ id, ballDef }));

    const hasRoles = isGeneratablePool(pool);
    let course: CourseDesc;
    let segmentIds: string[] = [];
    if (hasRoles) {
      const t = generateTrack({ seed: deriveTrackgenSeed(sampleSeed, clientSeed, 0), pool, registry });
      course = t.course;
      segmentIds = t.segmentIds;
    } else {
      course = buildDemoCourse(); // demo-style pool: fixed hand-authored course
    }

    const v = validateTrack(course, balls, { runs, serverSeed: sampleSeed, clientSeed, maxBiasIndex: 2.5, targetDurationMs: pool.trackGenerationConfig.targetDurationMs, durationVarianceMs: 6000 });
    const book = buildOddsBook({ course, balls, serverSeed: sampleSeed, clientSeed, runs }, DEFAULT_PRICING);
    return {
      poolId: pool.id, generated: hasRoles, segmentIds, runs,
      fairness: {
        flowRate: v.report.flowRate, biasIndex: v.report.biasIndex, everyBallWins: v.everyBallWins,
        avgDurationMs: v.report.avgDurationMs, maxDurationMs: v.report.maxDurationMs,
        wins: v.report.wins, passed: v.passed, reasons: v.reasons,
      },
      odds: { winner: book.winner, top3: book.top3, rtp: DEFAULT_PRICING.rtp, maxMultiplier: DEFAULT_PRICING.maxMultiplier },
    };
  });

  // ---- Pool race roster (msg 2549): which balls — fixtures + PUBLISHED authored — race ----
  // GET returns the pool's effective roster + the pool of balls eligible to fill it.
  app.get<{ Params: { id: string } }>("/admin/pools/:id/roster", async (req, reply) => {
    const pool = deps.content.pool(req.params.id) ?? ALL_POOLS.find((p) => p.id === req.params.id);
    if (!pool) return reply.code(404).send({ error: "unknown pool" });
    const authored = await drafts.list();
    const eligible = [
      ...ALL_BALLS.map((b) => ({ id: b.id, name: b.name, status: b.status, tint: colorOfDef(b), source: "fixture" as const })),
      ...authored.filter((b) => b.status === "published").map((b) => ({ id: b.id, name: b.name, status: b.status, tint: colorOfDef(b), source: "published" as const })),
    ];
    return { poolId: pool.id, ballCount: pool.ballCount, roster: pool.balls.slice(0, pool.ballCount), eligible };
  });

  // PUT sets the roster (cosmetic only — fairness is unaffected, ADR-004), persists the
  // override, applies it to the live content store, and regenerates the ready buffer so
  // the next races use the new balls.
  app.put<{ Params: { id: string }; Body: { balls: string[] } }>("/admin/pools/:id/roster", async (req, reply) => {
    const pool = deps.content.pool(req.params.id);
    if (!pool) return reply.code(404).send({ error: "unknown or inactive pool" });
    const balls = req.body?.balls;
    if (!Array.isArray(balls) || balls.length !== pool.ballCount || balls.some((b) => typeof b !== "string")) {
      return reply.code(400).send({ error: `roster must be exactly ${pool.ballCount} ball ids` });
    }
    // every entry must be a fixture OR a PUBLISHED authored ball — never a bare draft.
    for (const id of balls) {
      const fixture = registry.ball(id);
      const authored = await drafts.get(id);
      const ok = !!fixture || authored?.status === "published";
      if (!ok) return reply.code(422).send({ error: `ball "${id}" is not a fixture or a published ball` });
    }
    await rosters.set(pool.id, balls);
    deps.content.setPoolBalls(pool.id, balls);
    // regenerate the ready buffer so old-roster rounds don't keep playing (drain FIFO +
    // refill behind each reserve, which now mints rounds with the new roster).
    const drain = await deps.rounds.readyCount(pool.id);
    for (let i = 0; i < drain; i++) await deps.service.reserveNext(pool.id);
    await deps.service.refill(pool.id);
    await deps.audit.append("content_published", { kind: "pool_roster", poolId: pool.id, balls }, new Date().toISOString());
    return { ok: true, poolId: pool.id, roster: balls, regenerated: drain };
  });

  // Reset a pool back to its fixture roster (drop the override) + regenerate the buffer.
  app.delete<{ Params: { id: string } }>("/admin/pools/:id/roster", async (req, reply) => {
    const fixture = ALL_POOLS.find((p) => p.id === req.params.id);
    if (!fixture) return reply.code(404).send({ error: "unknown pool" });
    await rosters.remove(fixture.id);
    deps.content.setPoolBalls(fixture.id, [...fixture.balls]);
    const drain = await deps.rounds.readyCount(fixture.id);
    for (let i = 0; i < drain; i++) await deps.service.reserveNext(fixture.id);
    await deps.service.refill(fixture.id);
    return { ok: true, poolId: fixture.id, roster: fixture.balls.slice(0, fixture.ballCount), regenerated: drain };
  });

  // ---- Rounds replay (module 6) ----
  app.get<{ Querystring: { poolId?: string; limit?: string } }>("/admin/rounds", async (req) => {
    const all = await deps.rounds.list(req.query.poolId);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
    const rows = all.slice(-limit).reverse().map((r) => ({
      roundId: r.roundId, poolId: r.poolId, index: r.index, status: r.status,
      winner: r.recording.result.order[0], courseId: r.recording.course.id,
      createdAt: r.createdAt, revealed: r.recording.provablyFair.serverSeed !== null,
    }));
    return { rounds: rows, total: all.length };
  });

  app.get<{ Params: { id: string } }>("/admin/rounds/:id", async (req, reply) => {
    const round = await deps.rounds.get(req.params.id);
    if (!round) return reply.code(404).send({ error: "unknown round" });
    const pf = round.recording.provablyFair;
    return {
      roundId: round.roundId, poolId: round.poolId, status: round.status, createdAt: round.createdAt,
      result: round.recording.result, eventsCount: round.recording.events.length, framesCount: round.recording.frames.length,
      course: round.recording.course, coreVersion: round.recording.coreVersion,
      provablyFair: { commitment: pf.commitment, clientSeed: pf.clientSeed, nonce: pf.nonce, serverSeed: pf.serverSeed },
      chainAnchor: deps.service.anchorFor(round.poolId),
    };
  });

  // Replay bundle for the standalone player: the full course geometry + the
  // recording + derived summary. course is regenerated server-side from the round's
  // (server-only) seed, so it matches the recorded frames; the recording still
  // withholds the seed until reveal. Same {course,recording,derived} shape the
  // marbles-sim demo bundle uses. (Behind admin auth like the rest of the surface.)
  app.get<{ Params: { id: string } }>("/admin/rounds/:id/bundle", async (req, reply) => {
    const round = await deps.rounds.get(req.params.id);
    if (!round) return reply.code(404).send({ error: "unknown round" });
    return buildReplayBundle(deps, round);
  });

  // Regenerated course for a revealed round — lets the browser run the open-source
  // verifier (re-simulate + recordingHash parity) entirely client-side.
  app.get<{ Params: { id: string } }>("/admin/rounds/:id/course", async (req, reply) => {
    const round = await deps.rounds.get(req.params.id);
    if (!round) return reply.code(404).send({ error: "unknown round" });
    const pf = round.recording.provablyFair;
    if (!pf.serverSeed) return reply.code(409).send({ error: "server seed not revealed yet" });
    return { course: courseForRound(round.poolId, pf.serverSeed, pf.clientSeed, pf.nonce) };
  });

  // ---- Audit log (module 7) ----
  app.get<{ Querystring: { type?: string; limit?: string } }>("/admin/audit", async (req) => {
    let entries = [...(await deps.audit.list())];
    if (req.query.type) entries = entries.filter((e) => e.type === req.query.type);
    const limit = Math.min(500, Math.max(1, Number(req.query.limit ?? 100)));
    return { length: await deps.audit.length(), intact: (await deps.audit.verify()) === -1, entries: entries.slice(-limit).reverse() };
  });

  app.get("/admin/audit/export.csv", async (_req, reply) => {
    const entries = await deps.audit.list();
    const esc = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = ["seq,at,type,prevHash,hash,data"];
    for (const e of entries) lines.push([e.seq, esc(e.at), esc(e.type), esc(e.prevHash), esc(e.hash), esc(JSON.stringify(e.data))].join(","));
    reply.header("content-type", "text/csv").header("content-disposition", "attachment; filename=audit.csv");
    return lines.join("\n");
  });
}
