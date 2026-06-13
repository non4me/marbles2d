// The HTTP surface, exercised end to end with Fastify's inject (no socket): the
// host reserves a round, the player fetches its recording, and the provably-fair
// block goes from withheld seed → revealed-and-verifiable. Plus the 404 paths.

import { describe, it, expect, beforeAll } from "vitest";
import { commit, fromHex, buildDemoRegistry, DEMO_POOL } from "@marbles-race/core";
import { AuditLog } from "../audit/auditLog.js";
import { SeedChain, verifyChainLink } from "../provablyFair/seedChain.js";
import { MemoryContentStore, MemoryRoundStore } from "../storage/memory.js";
import { RoundService } from "../rounds/roundService.js";
import { OddsService } from "../odds/oddsService.js";
import { createServer } from "./server.js";

const TIP = new Uint8Array(32).map((_, i) => (i * 17 + 11) & 0xff);
const poolId = DEMO_POOL.id;

function buildApp() {
  const content = MemoryContentStore.from(buildDemoRegistry(), [DEMO_POOL]);
  const rounds = new MemoryRoundStore();
  const audit = new AuditLog();
  const service = new RoundService(content, rounds, audit, {
    bufferTarget: 3, clock: () => "2026-06-07T12:00:00.000Z", seedChainFor: () => new SeedChain(64, TIP),
  });
  const odds = new OddsService(content, { runs: 30 }); // small MC sample keeps the test fast
  return { content, rounds, audit, service, odds, poolId };
}

describe("backend HTTP API", () => {
  let app: ReturnType<typeof createServer>;
  beforeAll(async () => {
    const deps = buildApp();
    await deps.service.refill(deps.poolId);
    app = createServer(deps);
    await app.ready();
  });

  it("GET /health reports an intact audit chain", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, audit: { intact: true } });
  });

  it("GET /pools lists the active pool with a primed buffer + chain anchor", async () => {
    const res = await app.inject({ method: "GET", url: "/pools" });
    const pool = res.json().pools.find((p: { id: string }) => p.id === poolId);
    expect(pool).toMatchObject({ id: poolId, ballCount: DEMO_POOL.ballCount });
    expect(pool.ready).toBeGreaterThan(0);
    expect(pool.chainAnchor).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reserve → recording → reveal happy path", async () => {
    const reserve = await app.inject({ method: "POST", url: `/pools/${poolId}/reserve` });
    expect(reserve.statusCode).toBe(200);
    const { roundId, commitment } = reserve.json();
    expect(roundId).toContain(poolId);

    const rec = await app.inject({ method: "GET", url: `/rounds/${roundId}/recording` });
    expect(rec.statusCode).toBe(200);
    expect(rec.json().frames.length).toBeGreaterThan(1);

    const before = await app.inject({ method: "GET", url: `/rounds/${roundId}/provably-fair` });
    expect(before.json().serverSeed).toBeNull(); // withheld pre-reveal

    const revealed = (await app.inject({ method: "POST", url: `/rounds/${roundId}/reveal` })).json();
    expect(revealed.serverSeed).not.toBeNull();
    expect(commit(fromHex(revealed.serverSeed))).toBe(commitment);
    expect(verifyChainLink(revealed.serverSeed, commitment.replace("sha256:", ""))).toBe(true);
  });

  it("404s for an unknown pool and an unknown round", async () => {
    expect((await app.inject({ method: "POST", url: "/pools/nope/reserve" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/rounds/nope/recording" })).statusCode).toBe(404);
  });

  it("GET /v1/pools/:id/current-round returns a betting snapshot with ball summaries", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/pools/${poolId}/current-round` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ poolId, phase: "betting" });
    expect(body.balls).toHaveLength(DEMO_POOL.ballCount);
    expect(body.balls[0]).toHaveProperty("displayName");
    expect(body.provablyFair.seedCommit).toMatch(/^sha256:/);
    // odds wired through: per-ball winner market + a coarse bettingOptions multiplier.
    expect(body.markets.winner).toHaveLength(DEMO_POOL.ballCount);
    expect(body.bettingOptions.winner.available).toBe(true);
    expect(body.bettingOptions.winner.payoutMultiplier).toBeGreaterThan(1);
  });

  it("GET /v1/rounds/:id/verify exposes public PF data (seed withheld pre-reveal)", async () => {
    const peek = (await app.inject({ method: "GET", url: `/v1/pools/${poolId}/current-round` })).json();
    const res = await app.inject({ method: "GET", url: `/v1/rounds/${peek.roundId}/verify` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ roundId: peek.roundId, serverSeed: null });
    expect(body.serverSeedHash).toMatch(/^sha256:/);
    expect(Array.isArray(body.result.order)).toBe(true);
  });
});
