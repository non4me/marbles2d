// Tiny fetch client for the backend admin API (/admin/*). Override the base for a
// deployed backend with VITE_API_BASE.

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "http://localhost:4318";
export const API_BASE = BASE;

export async function api<T>(path: string): Promise<T> {
  const res = await fetch(BASE + path);
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function apiPost<T>(path: string): Promise<T> {
  const res = await fetch(BASE + path, { method: "POST" });
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** POST/PUT/DELETE with an optional JSON body. Surfaces the server's error message
 *  (e.g. validation issues) instead of a bare status code. */
export async function apiSend<T>(path: string, method: "POST" | "PUT" | "DELETE", body?: unknown): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; issues?: { path: string; message: string }[] };
  if (!res.ok) {
    const detail = json.issues?.map((i) => `${i.path}: ${i.message}`).join("; ");
    throw new Error(detail || json.error || `${path} → HTTP ${res.status}`);
  }
  return json;
}

// ---- response shapes (loose; mirror api/admin.ts) ----

export interface Overview {
  pools: { id: string; name: string; status: string; ballCount: number; segments: number }[];
  content: { segments: number; balls: number; obstacles: number; drafts: number };
  rounds: { total: number; byStatus: Record<string, number> };
  audit: { length: number; intact: boolean };
}

export interface SegmentCard {
  id: string; name: string; version: number; status: string; role: string;
  chaosLevel: number; difficulty: number; durationEstimateMs: number; themes: string[];
  obstacleCount: number; colliderCount: number; validated: boolean;
}

export interface PoolCard {
  id: string; name: string; status: string; ballCount: number;
  segments: string[]; balls: number; ready: number;
  trackGenerationConfig: { minSegments: number; maxSegments: number; targetChaosLevel: number; targetDurationMs: number; durationVarianceMs: number };
}

export interface BallCard {
  id: string; name: string; version: number; status: string;
  collection: string | null; license: string; tags: string[]; layers: number;
  baseTint: string | null; source: "fixture" | "draft"; editable: boolean;
}

export interface MarketPrice { ballId: number; probability: number; multiplier: number; ev: number }
export interface PoolValidation {
  poolId: string; generated: boolean; segmentIds: string[]; runs: number;
  fairness: null | {
    flowRate: number; biasIndex: number; everyBallWins: boolean;
    avgDurationMs: number; maxDurationMs: number; wins: number[]; passed: boolean; reasons: string[];
  };
  odds: { winner: MarketPrice[]; top3: MarketPrice[]; rtp: number; maxMultiplier: number };
}

export interface RoundRow {
  roundId: string; poolId: string; index: number; status: string;
  winner: number; courseId: string; createdAt: string; revealed: boolean;
}
export interface RoundDetail {
  roundId: string; poolId: string; status: string; createdAt: string;
  result: { order: number[]; finishTimesMs: number[] };
  eventsCount: number; framesCount: number;
  course: { id: string; version: number; hash: string };
  coreVersion: string;
  provablyFair: { commitment: string; clientSeed: string; nonce: number; serverSeed: string | null };
  chainAnchor: string;
}

export interface AuditEntry {
  seq: number; at: string; type: string; data: Record<string, unknown>; prevHash: string; hash: string;
}
export interface AuditResponse { length: number; intact: boolean; entries: AuditEntry[] }
