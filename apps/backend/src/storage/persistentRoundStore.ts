// Durable RoundStore over the three services (spec 02 topology):
//   • Postgres  — round metadata (status, provably-fair block, hashes) — queryable.
//   • Redis     — the ready-round FIFO buffer per pool (fast reserve).
//   • MinIO/S3  — the recording blob (frames are large; object storage, not a row).
// The server seed is withheld in the S3 blob and lives in a PG column; get() merges
// it in only once the round is revealed. Implements the same async RoundStore the
// in-memory impl does, so RoundService is unchanged.

import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { recordingHash, type Recording } from "@marbles-race/core";
import type { Persistence } from "./persistence.js";
import type { Round, RoundStore } from "./types.js";

interface RoundRow {
  round_id: string;
  pool_id: string;
  idx: number;
  status: Round["status"];
  server_seed: string | null;
  s3_key: string;
  created_at: Date;
  reserved_at: Date | null;
  settled_at: Date | null;
}

const iso = (d: Date): string => new Date(d).toISOString();

export class PersistentRoundStore implements RoundStore {
  private readonly pg: Persistence["pg"];
  private readonly redis: Persistence["redis"];
  private readonly s3: Persistence["s3"];
  private readonly bucket: string;

  constructor(p: Persistence) {
    this.pg = p.pg;
    this.redis = p.redis;
    this.s3 = p.s3;
    this.bucket = p.bucket;
  }

  private readyKey(poolId: string): string {
    return `marbles2d:ready:${poolId}`;
  }
  private recordingKey(roundId: string): string {
    return `recordings/${roundId}.json`;
  }

  private async putRecording(key: string, recording: Recording): Promise<void> {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: JSON.stringify(recording), ContentType: "application/json" }));
  }
  private async getRecording(key: string): Promise<Recording> {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const body = await res.Body!.transformToString();
    return JSON.parse(body) as Recording;
  }

  private async hydrate(row: RoundRow): Promise<Round> {
    const recording = await this.getRecording(row.s3_key);
    // server_seed is persisted from generation, but the CLIENT-facing recording must
    // withhold it until the round is settled (revealed). The seed is surfaced
    // server-only on round.serverSeedHex for course-regen/reveal.
    if (row.status === "settled" && row.server_seed) recording.provablyFair.serverSeed = row.server_seed;
    const round: Round = { roundId: row.round_id, poolId: row.pool_id, index: row.idx, status: row.status, recording, createdAt: iso(row.created_at) };
    if (row.server_seed) round.serverSeedHex = row.server_seed;
    if (row.reserved_at) round.reservedAt = iso(row.reserved_at);
    if (row.settled_at) round.settledAt = iso(row.settled_at);
    return round;
  }

  async put(round: Round): Promise<void> {
    const pf = round.recording.provablyFair;
    const key = this.recordingKey(round.roundId);
    await this.putRecording(key, round.recording); // blob holds serverSeed=null (withheld)
    // server_seed is persisted from generation (round.serverSeedHex), server-only; the
    // blob + client recording still withhold it until reveal (hydrate gates on status).
    await this.pg.query(
      `INSERT INTO rounds (round_id,pool_id,idx,status,commitment,client_seed,nonce,server_seed,recording_hash,course_id,winner,s3_key,created_at,reserved_at,settled_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (round_id) DO UPDATE SET status=EXCLUDED.status, server_seed=EXCLUDED.server_seed, reserved_at=EXCLUDED.reserved_at, settled_at=EXCLUDED.settled_at`,
      [round.roundId, round.poolId, round.index, round.status, pf.commitment, pf.clientSeed, pf.nonce, round.serverSeedHex ?? pf.serverSeed,
        recordingHash(round.recording), round.recording.course.id, round.recording.result.order[0] ?? null, key,
        round.createdAt, round.reservedAt ?? null, round.settledAt ?? null],
    );
    if (round.status === "ready") await this.redis.rpush(this.readyKey(round.poolId), round.roundId);
  }

  async get(roundId: string): Promise<Round | undefined> {
    const { rows } = await this.pg.query<RoundRow>("SELECT * FROM rounds WHERE round_id=$1", [roundId]);
    return rows[0] ? this.hydrate(rows[0]) : undefined;
  }

  async readyCount(poolId: string): Promise<number> {
    return this.redis.llen(this.readyKey(poolId));
  }

  async peekReady(poolId: string): Promise<Round | undefined> {
    const id = await this.redis.lindex(this.readyKey(poolId), 0);
    return id ? this.get(id) : undefined;
  }

  async reserveNext(poolId: string, at: string): Promise<Round | undefined> {
    const id = await this.redis.lpop(this.readyKey(poolId)); // atomic FIFO pop
    if (!id) return undefined;
    await this.pg.query("UPDATE rounds SET status='reserved', reserved_at=$2 WHERE round_id=$1", [id, at]);
    return this.get(id);
  }

  async reveal(roundId: string, serverSeedHex: string, at: string): Promise<Round> {
    await this.pg.query("UPDATE rounds SET status='settled', server_seed=$2, settled_at=$3 WHERE round_id=$1", [roundId, serverSeedHex, at]);
    const round = await this.get(roundId);
    if (!round) throw new Error(`reveal: unknown round ${roundId}`);
    return round;
  }

  async list(poolId?: string): Promise<Round[]> {
    const { rows } = poolId
      ? await this.pg.query<RoundRow>("SELECT * FROM rounds WHERE pool_id=$1 ORDER BY created_at", [poolId])
      : await this.pg.query<RoundRow>("SELECT * FROM rounds ORDER BY created_at");
    return Promise.all(rows.map((r) => this.hydrate(r)));
  }
}
