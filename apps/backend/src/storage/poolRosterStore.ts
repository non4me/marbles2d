// Pool roster overrides. A pool's RACE roster is a fixture (ContentPool.balls), but
// once a designer publishes custom cosmetic balls (msg 2549) they can swap them into a
// pool's roster so the published balls actually race. The override is just a list of
// ball-def ids; physics is identical for every ball (ADR-004), so a roster swap is
// purely cosmetic and never affects fairness — only which skins appear.
//
// Two impls mirror the rest of storage: in-memory (tests / no DB) and Postgres.

import type { Pool } from "pg";

export interface PoolRosterStore {
  /** The override roster for a pool, or undefined if it still uses the fixture roster. */
  get(poolId: string): Promise<string[] | undefined>;
  /** Every stored override, applied to the content store at boot. */
  all(): Promise<Array<{ poolId: string; balls: string[] }>>;
  set(poolId: string, balls: string[]): Promise<void>;
  remove(poolId: string): Promise<boolean>;
}

export class MemoryPoolRosterStore implements PoolRosterStore {
  private readonly m = new Map<string, string[]>();
  async get(poolId: string): Promise<string[] | undefined> {
    return this.m.get(poolId);
  }
  async all(): Promise<Array<{ poolId: string; balls: string[] }>> {
    return [...this.m.entries()].map(([poolId, balls]) => ({ poolId, balls }));
  }
  async set(poolId: string, balls: string[]): Promise<void> {
    this.m.set(poolId, balls);
  }
  async remove(poolId: string): Promise<boolean> {
    return this.m.delete(poolId);
  }
}

export class PgPoolRosterStore implements PoolRosterStore {
  constructor(private readonly pg: Pool) {}
  async get(poolId: string): Promise<string[] | undefined> {
    const { rows } = await this.pg.query<{ balls: string[] }>("SELECT balls FROM pool_rosters WHERE pool_id = $1", [poolId]);
    return rows[0]?.balls;
  }
  async all(): Promise<Array<{ poolId: string; balls: string[] }>> {
    const { rows } = await this.pg.query<{ pool_id: string; balls: string[] }>("SELECT pool_id, balls FROM pool_rosters");
    return rows.map((r) => ({ poolId: r.pool_id, balls: r.balls }));
  }
  async set(poolId: string, balls: string[]): Promise<void> {
    await this.pg.query(
      "INSERT INTO pool_rosters (pool_id, balls, updated_at) VALUES ($1, $2, now()) " +
        "ON CONFLICT (pool_id) DO UPDATE SET balls = EXCLUDED.balls, updated_at = now()",
      [poolId, JSON.stringify(balls)],
    );
  }
  async remove(poolId: string): Promise<boolean> {
    const res = await this.pg.query("DELETE FROM pool_rosters WHERE pool_id = $1", [poolId]);
    return (res.rowCount ?? 0) > 0;
  }
}
