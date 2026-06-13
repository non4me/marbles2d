// Real backing services (D3): Postgres (durable round metadata + audit chain),
// Redis (the ready-round FIFO buffer), MinIO/S3 (recording blobs). This module owns
// the clients, the schema migration, and bucket creation; the stores built on top
// (PersistentRoundStore, PgAuditLog) take these handles. When the env vars are
// absent the backend stays fully in-memory, so tests + the demo need no services.

import { Pool } from "pg";
import { Redis } from "ioredis";
import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

export interface PersistenceConfig {
  databaseUrl: string;
  redisUrl: string;
  s3: { endpoint: string; region: string; accessKey: string; secretKey: string; bucket: string };
}

export interface Persistence {
  pg: Pool;
  redis: Redis;
  s3: S3Client;
  bucket: string;
  /** Create tables (idempotent) + ensure the bucket exists. */
  migrate(): Promise<void>;
  close(): Promise<void>;
}

/** Read persistence config from the environment, or null when DATABASE_URL is unset. */
export function persistenceConfigFromEnv(env: NodeJS.ProcessEnv = process.env): PersistenceConfig | null {
  if (!env.DATABASE_URL) return null;
  return {
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL ?? "redis://localhost:6380",
    s3: {
      endpoint: env.S3_ENDPOINT ?? "http://localhost:9100",
      region: env.S3_REGION ?? "us-east-1",
      accessKey: env.S3_ACCESS_KEY ?? "marbles",
      secretKey: env.S3_SECRET_KEY ?? "minioadmin",
      bucket: env.S3_BUCKET ?? "marbles2d",
    },
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS rounds (
  round_id      text PRIMARY KEY,
  pool_id       text NOT NULL,
  idx           integer NOT NULL,
  status        text NOT NULL,
  commitment    text NOT NULL,
  client_seed   text NOT NULL,
  nonce         integer NOT NULL,
  server_seed   text,
  recording_hash text NOT NULL,
  course_id     text NOT NULL,
  winner        integer,
  s3_key        text NOT NULL,
  created_at    timestamptz NOT NULL,
  reserved_at   timestamptz,
  settled_at    timestamptz
);
CREATE INDEX IF NOT EXISTS rounds_pool_status ON rounds (pool_id, status, created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  seq        bigint PRIMARY KEY,
  at         text NOT NULL,   -- stored verbatim: it is part of the hash preimage
  type       text NOT NULL,
  data       jsonb NOT NULL,
  prev_hash  text NOT NULL,
  hash       text NOT NULL
);

CREATE TABLE IF NOT EXISTS ball_drafts (
  id         text PRIMARY KEY,
  json       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pool_rosters (
  pool_id    text PRIMARY KEY,
  balls      jsonb NOT NULL,   -- string[] of ball-def ids that race in this pool (overrides the fixture roster)
  updated_at timestamptz NOT NULL DEFAULT now()
);
`;

export function createPersistence(cfg: PersistenceConfig): Persistence {
  const pg = new Pool({ connectionString: cfg.databaseUrl, max: 8 });
  const redis = new Redis(cfg.redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 });
  const s3 = new S3Client({
    endpoint: cfg.s3.endpoint,
    region: cfg.s3.region,
    credentials: { accessKeyId: cfg.s3.accessKey, secretAccessKey: cfg.s3.secretKey },
    forcePathStyle: true, // required for MinIO
  });
  const bucket = cfg.s3.bucket;

  return {
    pg, redis, s3, bucket,
    async migrate() {
      await pg.query(SCHEMA);
      try {
        await s3.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch {
        await s3.send(new CreateBucketCommand({ Bucket: bucket }));
      }
    },
    async close() {
      await pg.end();
      redis.disconnect();
      s3.destroy();
    },
  };
}

/** Best-effort reachability probe (used to SKIP integration tests when services are down). */
export async function persistenceReachable(cfg: PersistenceConfig): Promise<boolean> {
  const p = createPersistence(cfg);
  try {
    await p.pg.query("SELECT 1");
    await p.redis.ping();
    await p.s3.send(new HeadBucketCommand({ Bucket: p.bucket })).catch(() => undefined); // bucket may not exist yet — ok
    return true;
  } catch {
    return false;
  } finally {
    await p.close().catch(() => undefined);
  }
}
