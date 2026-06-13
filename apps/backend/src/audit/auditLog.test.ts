// The audit log must be tamper-evident: an intact chain verifies, and altering any
// past entry breaks every link from that point on.

import { describe, it, expect } from "vitest";
import { AuditLog, type AuditEntry } from "./auditLog.js";

const T = "2026-06-07T12:00:00.000Z";

describe("AuditLog", () => {
  it("chains entries (each commits to the previous hash) and verifies intact", async () => {
    const log = new AuditLog();
    const a = await log.append("round_generated", { roundId: "p:r1" }, T);
    const b = await log.append("round_reserved", { roundId: "p:r1" }, T);
    const c = await log.append("seed_revealed", { roundId: "p:r1" }, T);
    expect([a.seq, b.seq, c.seq]).toEqual([0, 1, 2]);
    expect(b.prevHash).toBe(a.hash);
    expect(c.prevHash).toBe(b.hash);
    expect(a.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(await log.verify()).toBe(-1); // intact
  });

  it("detects tampering with a past entry", async () => {
    const log = new AuditLog();
    await log.append("round_generated", { roundId: "p:r1", winner: 3 }, T);
    await log.append("round_generated", { roundId: "p:r2", winner: 5 }, T);
    await log.append("round_generated", { roundId: "p:r3", winner: 1 }, T);
    // mutate entry 1 in place (the store holds the live object).
    ((await log.list())[1] as AuditEntry).data.winner = 999;
    expect(await log.verify()).toBe(1); // first broken link is seq 1
  });

  it("an empty log is trivially intact", async () => {
    expect(await new AuditLog().verify()).toBe(-1);
  });
});
