// Postgres-backed audit log: the same tamper-evident hash chain as the in-memory
// AuditLog, persisted. Appends serialize via a transaction-scoped advisory lock so
// the seq + prevHash linkage stays correct under concurrency. The hash preimage is
// computed by the shared `auditHash`, so an auditor reproduces identical bytes and
// `verify()` recomputes the whole chain from Postgres.

import { AUDIT_GENESIS, auditHash, type AuditEntry, type AuditEventType, type AuditSink } from "./auditLog.js";
import type { Persistence } from "../storage/persistence.js";

// Arbitrary constant key for pg_advisory_xact_lock — serialises concurrent appends.
const APPEND_LOCK = 0x6d617262;

interface AuditRow {
  seq: string | number;
  at: string;
  type: AuditEventType;
  data: Record<string, unknown>;
  prev_hash: string;
  hash: string;
}

const rowToEntry = (r: AuditRow): AuditEntry => ({
  seq: Number(r.seq), at: r.at, type: r.type, data: r.data, prevHash: r.prev_hash, hash: r.hash,
});

export class PgAuditLog implements AuditSink {
  constructor(private readonly pg: Persistence["pg"]) {}

  async append(type: AuditEventType, data: Record<string, unknown>, at: string): Promise<AuditEntry> {
    const client = await this.pg.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [APPEND_LOCK]);
      const { rows } = await client.query<{ seq: string; hash: string }>("SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1");
      const prev = rows[0];
      const seq = prev ? Number(prev.seq) + 1 : 0;
      const prevHash = prev ? prev.hash : AUDIT_GENESIS;
      const hash = auditHash({ seq, at, type, data, prevHash });
      await client.query(
        "INSERT INTO audit_log (seq, at, type, data, prev_hash, hash) VALUES ($1,$2,$3,$4,$5,$6)",
        [seq, at, type, JSON.stringify(data), prevHash, hash],
      );
      await client.query("COMMIT");
      return { seq, at, type, data, prevHash, hash };
    } catch (e) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async list(): Promise<readonly AuditEntry[]> {
    const { rows } = await this.pg.query<AuditRow>("SELECT seq, at, type, data, prev_hash, hash FROM audit_log ORDER BY seq");
    return rows.map(rowToEntry);
  }

  async length(): Promise<number> {
    const { rows } = await this.pg.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_log");
    return rows[0]?.n ?? 0;
  }

  async verify(): Promise<number> {
    const { rows } = await this.pg.query<AuditRow>("SELECT seq, at, type, data, prev_hash, hash FROM audit_log ORDER BY seq");
    let prevHash = AUDIT_GENESIS;
    for (const row of rows) {
      const e = rowToEntry(row);
      const expected = auditHash({ seq: e.seq, at: e.at, type: e.type, data: e.data, prevHash });
      if (e.prevHash !== prevHash || e.hash !== expected) return e.seq;
      prevHash = e.hash;
    }
    return -1;
  }
}
