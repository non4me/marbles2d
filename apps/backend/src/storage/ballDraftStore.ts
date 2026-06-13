// Authored ball-def drafts. The MVP content set is fixtures (D2), but the admin's
// ball editor lets a designer author/edit a BallDef and persist it as a draft.
// Drafts are cosmetic-only artifacts (physicsOverride is null — ADR-004), kept
// separate from the published fixtures; the catalog overlays drafts on top.
//
// Two impls mirror the rest of storage: in-memory (tests / no DB) and Postgres
// (the persistence pass). Wiring a published draft into live round-generation
// (publish → registry reload) is a later content pass; this layer is authoring.

import type { Pool } from "pg";
import type { BallDef } from "@marbles-race/core";

export interface BallDraftStore {
  list(): Promise<BallDef[]>;
  get(id: string): Promise<BallDef | undefined>;
  put(def: BallDef): Promise<void>;
  remove(id: string): Promise<boolean>;
}

export class MemoryBallDraftStore implements BallDraftStore {
  private readonly m = new Map<string, BallDef>();
  async list(): Promise<BallDef[]> {
    return [...this.m.values()];
  }
  async get(id: string): Promise<BallDef | undefined> {
    return this.m.get(id);
  }
  async put(def: BallDef): Promise<void> {
    this.m.set(def.id, def);
  }
  async remove(id: string): Promise<boolean> {
    return this.m.delete(id);
  }
}

export class PgBallDraftStore implements BallDraftStore {
  constructor(private readonly pg: Pool) {}
  async list(): Promise<BallDef[]> {
    const { rows } = await this.pg.query<{ json: BallDef }>("SELECT json FROM ball_drafts ORDER BY updated_at DESC");
    return rows.map((r) => r.json);
  }
  async get(id: string): Promise<BallDef | undefined> {
    const { rows } = await this.pg.query<{ json: BallDef }>("SELECT json FROM ball_drafts WHERE id = $1", [id]);
    return rows[0]?.json;
  }
  async put(def: BallDef): Promise<void> {
    // node-pg serialises a JS object to the jsonb column; read-back parses it.
    await this.pg.query(
      "INSERT INTO ball_drafts (id, json, updated_at) VALUES ($1, $2, now()) " +
        "ON CONFLICT (id) DO UPDATE SET json = EXCLUDED.json, updated_at = now()",
      [def.id, def],
    );
  }
  async remove(id: string): Promise<boolean> {
    const res = await this.pg.query("DELETE FROM ball_drafts WHERE id = $1", [id]);
    return (res.rowCount ?? 0) > 0;
  }
}
