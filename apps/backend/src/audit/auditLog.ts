// Append-only, hash-chained audit log (spec 02 "audit log", spec 09 compliance:
// "audit trail с воспроизводимостью"). Every entry commits to the previous entry's
// hash, so the log is tamper-evident: change any past entry and every subsequent
// hash breaks. Hashing uses core's canonical serializer, so an auditor reproduces
// the exact bytes. This is the in-memory shape; the persistence pass swaps the
// store for Postgres while keeping the chaining identical.

import { canonicalHash } from "@marbles-race/core";

export type AuditEventType =
  | "round_generated"
  | "round_reserved"
  | "seed_revealed"
  | "pool_activated"
  | "content_published";

export interface AuditEntry {
  seq: number;
  /** ISO timestamp (passed in — the log never reads the clock itself). */
  at: string;
  type: AuditEventType;
  /** Event payload (ids, hashes, commitments — never secrets like an unrevealed seed). */
  data: Record<string, unknown>;
  /** Hash of the previous entry ("sha256:…" of the genesis sentinel for seq 0). */
  prevHash: string;
  /** Hash over {seq, at, type, data, prevHash} — this entry's link in the chain. */
  hash: string;
}

export const AUDIT_GENESIS = "sha256:0000000000000000000000000000000000000000000000000000000000000000";

/** Compute one chain link's hash. Shared by every AuditSink impl so the bytes match. */
export function auditHash(e: { seq: number; at: string; type: AuditEventType; data: Record<string, unknown>; prevHash: string }): string {
  return canonicalHash({ seq: e.seq, at: e.at, type: e.type, data: e.data, prevHash: e.prevHash });
}

/** Tamper-evident, append-only audit log (async so Postgres slots in behind it). */
export interface AuditSink {
  append(type: AuditEventType, data: Record<string, unknown>, at: string): Promise<AuditEntry>;
  list(): Promise<readonly AuditEntry[]>;
  length(): Promise<number>;
  /** First broken seq, or -1 if intact. */
  verify(): Promise<number>;
}

export class AuditLog implements AuditSink {
  private readonly entries: AuditEntry[] = [];

  /** Append an event and return the sealed entry (with its chain hash). */
  async append(type: AuditEventType, data: Record<string, unknown>, at: string): Promise<AuditEntry> {
    const prevHash = this.entries.length === 0 ? AUDIT_GENESIS : this.entries[this.entries.length - 1]!.hash;
    const seq = this.entries.length;
    const hash = auditHash({ seq, at, type, data, prevHash });
    const entry: AuditEntry = { seq, at, type, data, prevHash, hash };
    this.entries.push(entry);
    return entry;
  }

  /** A read-only snapshot of the chain. */
  async list(): Promise<readonly AuditEntry[]> {
    return this.entries.slice();
  }

  async length(): Promise<number> {
    return this.entries.length;
  }

  /**
   * Recompute the whole chain and confirm every link. Returns the seq of the first
   * broken entry, or -1 if the log is intact. (An auditor runs this over an export.)
   */
  async verify(): Promise<number> {
    let prevHash = AUDIT_GENESIS;
    for (const e of this.entries) {
      const expected = auditHash({ seq: e.seq, at: e.at, type: e.type, data: e.data, prevHash });
      if (e.prevHash !== prevHash || e.hash !== expected) return e.seq;
      prevHash = e.hash;
    }
    return -1;
  }
}
