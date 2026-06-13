// Fastify HTTP surface (spec 02 endpoints). Thin: it maps requests onto the
// RoundService + stores and serializes. Built as a factory returning the Fastify
// instance (not listening) so tests drive it with `app.inject` — no real port.
//
// Host-facing: reserve the next round, fetch its recording (what the player
// replays), read/reveal the provably-fair block. Payouts live on the host.
//
// The stores + audit are async (a real DB may sit behind them), so handlers await.

import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { recordingHash } from "@marbles-race/core";
import type { Round } from "../storage/types.js";
import { registerAdmin } from "./admin.js";
import { buildReplayBundle } from "./bundle.js";
import type { ServerDeps } from "./deps.js";

export type { ServerDeps } from "./deps.js";

const fairBlock = async (deps: ServerDeps, roundId: string) => {
  const round = await deps.rounds.get(roundId);
  if (!round) return undefined;
  const pf = round.recording.provablyFair;
  return {
    roundId,
    poolId: round.poolId,
    status: round.status,
    nonce: pf.nonce,
    clientSeed: pf.clientSeed,
    commitment: pf.commitment,
    serverSeed: pf.serverSeed, // null until revealed
    chainAnchor: deps.service.anchorFor(round.poolId),
    recordingHash: recordingHash(round.recording),
  };
};

export function createServer(deps: ServerDeps, opts: { logger?: boolean; cors?: boolean; adminDist?: string; playerDist?: string } = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });
  // CORS for the admin SPA (separate origin in dev). Permissive: the admin is an
  // internal tool; production fronts it with auth + a tight origin allow-list.
  if (opts.cors ?? true) void app.register(cors, { origin: true });
  // The standalone replay player, served at /play (so the admin's "Watch" links to
  // /play/?roundId=… on the same origin). decorateReply:false → second static plugin.
  if (opts.playerDist) void app.register(fastifyStatic, { root: opts.playerDist, prefix: "/play/", decorateReply: false });
  // When ADMIN_DIST points at the built SPA, this backend also serves it from `/`
  // (same origin → no CORS in prod). The admin is hash-routed, so the only document
  // request is `/` (→ index.html); assets live under `/assets/*`. Explicit API
  // routes (/health, /pools, /v1/*, /admin/*, /audit, /play/*) win over the static wildcard.
  if (opts.adminDist) void app.register(fastifyStatic, { root: opts.adminDist, prefix: "/" });

  app.get("/health", async () => ({ ok: true, audit: { length: await deps.audit.length(), intact: (await deps.audit.verify()) === -1 } }));

  app.get("/pools", async () => ({
    pools: await Promise.all(deps.content.activePools().map(async (p) => ({
      id: p.id, name: p.name, ballCount: p.ballCount,
      ready: await deps.rounds.readyCount(p.id), chainAnchor: deps.service.anchorFor(p.id),
    }))),
  }));

  // Host reserves the next ready round for a pool (the buffer refills behind it).
  app.post<{ Params: { poolId: string } }>("/pools/:poolId/reserve", async (req, reply) => {
    const pool = deps.content.pool(req.params.poolId);
    if (!pool || pool.status !== "active") return reply.code(404).send({ error: "unknown or inactive pool" });
    const round = await deps.service.reserveNext(req.params.poolId);
    if (!round) return reply.code(503).send({ error: "round buffer empty, retry shortly" });
    const pf = round.recording.provablyFair;
    return { roundId: round.roundId, poolId: round.poolId, nonce: pf.nonce, commitment: pf.commitment, clientSeed: pf.clientSeed };
  });

  // The player fetches the full recording (frames + events) at race start.
  app.get<{ Params: { roundId: string } }>("/rounds/:roundId/recording", async (req, reply) => {
    const round = await deps.rounds.get(req.params.roundId);
    if (!round) return reply.code(404).send({ error: "unknown round" });
    return round.recording;
  });

  app.get<{ Params: { roundId: string } }>("/rounds/:roundId/provably-fair", async (req, reply) => {
    const block = await fairBlock(deps, req.params.roundId);
    if (!block) return reply.code(404).send({ error: "unknown round" });
    return block;
  });

  // Post-race reveal of the server seed (operator / scheduled). Idempotent-ish:
  // revealing an already-settled round just returns the current block.
  app.post<{ Params: { roundId: string } }>("/rounds/:roundId/reveal", async (req, reply) => {
    const round = await deps.rounds.get(req.params.roundId);
    if (!round) return reply.code(404).send({ error: "unknown round" });
    if (round.status !== "settled") await deps.service.reveal(req.params.roundId);
    return fairBlock(deps, req.params.roundId);
  });

  app.get("/audit", async () => ({ length: await deps.audit.length(), intact: (await deps.audit.verify()) === -1, entries: await deps.audit.list() }));

  // ---- /v1: the player-facing REST contract (spec 03 §"REST endpoints") ----
  registerV1(app, deps);
  // ---- /admin: the admin SPA surface (spec 08) ----
  registerAdmin(app, deps);
  return app;
}

/** Build the betting-phase snapshot a player shows during the betting window. */
function bettingSnapshot(deps: ServerDeps, round: Round) {
  const pool = deps.content.pool(round.poolId);
  const registry = deps.content.registry();
  const finishTimes = round.recording.result.finishTimesMs;
  const book = deps.odds.bookFor(round.poolId);
  // the protocol's coarse bettingOptions: a representative (favourite = lowest) multiplier.
  const favourite = (prices: { multiplier: number }[]): number =>
    prices.length ? Math.min(...prices.map((p) => p.multiplier)) : 0;
  return {
    poolId: round.poolId,
    roundId: round.roundId,
    phase: "betting" as const,
    track: {
      estimatedDurationMs: finishTimes[finishTimes.length - 1] ?? 0,
      segments: [round.recording.course.id],
      obstacleCount: round.recording.balls.length, // placeholder until segment-composed tracks (M-trackgen)
      chaosLevel: pool?.trackGenerationConfig.targetChaosLevel ?? 5,
    },
    balls: round.recording.balls.map((b) => {
      const def = registry.ball(b.ballDef);
      return { id: b.id, ballDef: b.ballDef, colorLabel: (def?.name ?? b.ballDef).toLowerCase(), displayName: def?.name ?? b.ballDef };
    }),
    // full per-ball odds (enrichment); the protocol's flat bettingOptions summarise it.
    markets: book ? { winner: book.winner, top3: book.top3 } : undefined,
    bettingOptions: {
      winner: { available: !!book, payoutMultiplier: book ? favourite(book.winner) : 0 },
      top3: { available: !!book, payoutMultiplier: book ? favourite(book.top3) : 0 },
      exactOrder: { available: false, payoutMultiplier: 0 }, // too sparse to price in MVP (R17)
    },
    provablyFair: { seedCommit: round.recording.provablyFair.commitment },
  };
}

function registerV1(app: FastifyInstance, deps: ServerDeps): void {
  app.get<{ Params: { poolId: string } }>("/v1/pools/:poolId/current-round", async (req, reply) => {
    const pool = deps.content.pool(req.params.poolId);
    if (!pool || pool.status !== "active") return reply.code(404).send({ error: "unknown or inactive pool" });
    const round = await deps.rounds.peekReady(req.params.poolId);
    if (!round) return reply.code(503).send({ error: "no round ready, retry shortly" });
    return bettingSnapshot(deps, round);
  });

  app.get<{ Params: { roundId: string } }>("/v1/rounds/:roundId/recording", async (req, reply) => {
    const round = await deps.rounds.get(req.params.roundId);
    if (!round) return reply.code(404).send({ error: "unknown round" });
    return round.recording;
  });

  // Public verification data (no token) — what the open-source verifier reads.
  app.get<{ Params: { roundId: string } }>("/v1/rounds/:roundId/verify", async (req, reply) => {
    const round = await deps.rounds.get(req.params.roundId);
    if (!round) return reply.code(404).send({ error: "unknown round" });
    const pf = round.recording.provablyFair;
    return {
      roundId: round.roundId,
      serverSeedHash: pf.commitment,
      serverSeed: pf.serverSeed, // null until revealed
      clientSeed: pf.clientSeed,
      nonce: pf.nonce,
      result: { order: round.recording.result.order },
    };
  });

  // Public replay bundle (no auth) — same builder as /admin, used by the embedded
  // player on the investor demo page. The seed is only present once the round is
  // revealed, so a bundle of an unrevealed round can't be used to predict it.
  app.get<{ Params: { roundId: string } }>("/v1/rounds/:roundId/bundle", async (req, reply) => {
    const round = await deps.rounds.get(req.params.roundId);
    if (!round) return reply.code(404).send({ error: "unknown round" });
    return buildReplayBundle(deps, round);
  });

  // Public demo driver: reserve the next round on the demo pool and reveal it
  // immediately (the race is already fully computed, so revealing the seed is
  // safe and makes the player's provably-fair check show "✓ verified"). The
  // investor demo page polls this in a loop. Picks a "generated" pool by name,
  // else the first active pool.
  app.post("/v1/demo/next", async (_req, reply) => {
    const pools = deps.content.activePools();
    const pool = pools.find((p) => /generat/i.test(p.id) || /generat/i.test(p.name)) ?? pools[0];
    if (!pool) return reply.code(503).send({ error: "no active pool" });
    const round = await deps.service.reserveNext(pool.id);
    if (!round) return reply.code(503).send({ error: "round buffer empty, retry shortly" });
    // reveal so the public bundle carries the server seed → player verifies the commitment.
    if (round.status !== "settled") await deps.service.reveal(round.roundId);
    return { roundId: round.roundId, poolId: pool.id };
  });
}
