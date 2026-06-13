import { useCallback, useEffect, useRef, useState } from "react";
import { apiPost } from "../api";
import type { Overview } from "../api";
import { useFetch } from "../hooks";
import { BackendError } from "../components";

// Demo mode (msg 2543): an INFINITE, self-generating cycle of races. It reserves a
// freshly generated round from a pool, embeds the standalone replay player (which
// auto-plays from t=0 when iframed and posts RACE_FINISHED on completion — spec 03),
// holds on the finish lineup, then reserves the next round and swaps the iframe.
// Nothing is simulated here; the host only orchestrates reserve → watch → repeat.

interface Reserved { roundId: string; poolId: string }

const HOLD_MS = 10_000; // results pause after a finish (msg 2548) — also used to PREPARE the next race
const WATCHDOG_MS = 95_000; // if a race never signals finish (≤90s cap + slack), advance anyway
const RETRY_MS = 3000; // buffer-empty backoff

export function Demo() {
  const { data: ov, error: ovErr } = useFetch<Overview>("/admin/overview");
  const activePools = (ov?.pools ?? []).filter((p) => p.status === "active");

  const [poolId, setPoolId] = useState("");
  const [running, setRunning] = useState(true);
  const [count, setCount] = useState(0);
  const [round, setRound] = useState<string | null>(null);
  const [status, setStatus] = useState("starting…");
  const [err, setErr] = useState<string | null>(null);

  // refs so the long-lived message/timeout callbacks always see current values
  const runningRef = useRef(running);
  const poolRef = useRef(poolId);
  const timer = useRef<number | null>(null);
  runningRef.current = running;
  poolRef.current = poolId;

  const clearTimer = (): void => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; } };

  // reserve the next generated round and start it, then arm the stall watchdog. This is the
  // SOLE reserve path (one reserve per race, never an orphan): it runs once at startup and
  // once at the end of each results pause. The embedded player holds the finish line-up the
  // whole pause, so nothing resets mid-pause (msg 2548).
  const runNext = useCallback(async (): Promise<void> => {
    clearTimer();
    if (!runningRef.current || !poolRef.current) return;
    setStatus("reserving next race…");
    try {
      const r = await apiPost<Reserved>(`/pools/${encodeURIComponent(poolRef.current)}/reserve`);
      if (!runningRef.current) return;
      // Reveal the (already-computed) round BEFORE the iframe loads its bundle, so the
      // server seed is present and the player's provably-fair check reads "✓ verified"
      // (msg 2578). Best-effort: a failed reveal just leaves it "unverified", never blocks.
      try { await apiPost(`/rounds/${encodeURIComponent(r.roundId)}/reveal`); } catch { /* non-fatal */ }
      if (!runningRef.current) return;
      setErr(null);
      setRound(r.roundId);
      setCount((c) => c + 1);
      setStatus(`racing · ${r.roundId}`);
      timer.current = window.setTimeout(() => void runNext(), WATCHDOG_MS); // stall guard
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setStatus("round buffer empty — retrying…");
      timer.current = window.setTimeout(() => void runNext(), RETRY_MS);
    }
  }, []);

  // default to the GENERATED long-track pool (the redesigned ~30s race) — fall back to the
  // most-composed pool, then the first active. The plain "demo" pool is a short legacy course.
  useEffect(() => {
    if (poolId || !activePools.length) return;
    const best = activePools.find((p) => /generat/i.test(p.id))
      ?? [...activePools].sort((a, b) => b.segments - a.segments)[0]!;
    setPoolId(best.id);
  }, [activePools, poolId]);

  // the player signals RACE_FINISHED (same-origin postMessage) → hold ~10s on the results
  // (the player now keeps the finish line-up on screen the whole time), then run the next
  // race. clearTimer makes a duplicate finish message harmless — it just re-arms the one hold.
  useEffect(() => {
    const onMsg = (ev: MessageEvent): void => {
      if (ev.origin !== window.location.origin) return;
      const m = ev.data as { type?: string } | null;
      if (!m || m.type !== "RACE_FINISHED" || !runningRef.current) return;
      clearTimer();
      setStatus("finish · showing results · next race in 10s…");
      timer.current = window.setTimeout(() => void runNext(), HOLD_MS);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [runNext]);

  // (re)start the cycle when it's switched on or the pool changes; stop clears timers.
  useEffect(() => {
    if (running && poolId) { setRound(null); void runNext(); }
    else clearTimer();
    return clearTimer;
  }, [running, poolId, runNext]);

  const playerSrc = round ? `/play/?roundId=${encodeURIComponent(round)}` : null;

  return (
    <div className="demo">
      <div className="demo-head">
        <div>
          <h1 style={{ margin: 0 }}>Demo</h1>
          <p className="sub" style={{ margin: "2px 0 0" }}>Infinite self-generating cycle of races — reserve → watch → repeat.</p>
        </div>
        <div className="demo-controls">
          {activePools.length > 1 && (
            <select value={poolId} onChange={(e) => setPoolId(e.target.value)} disabled={running}>
              {activePools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <span className="pill">race #{count}</span>
          <button onClick={() => setRunning((r) => !r)} className={running ? "ghost" : ""}>
            {running ? "⏸ Pause" : "▶ Start"}
          </button>
        </div>
      </div>

      {ovErr && <BackendError error={ovErr} />}
      {err && <div className="err" style={{ marginBottom: 10 }}>{err}</div>}

      <div className="demo-stage">
        {playerSrc ? (
          <iframe key={round} src={playerSrc} title="marbles2d demo" className="demo-frame" allow="autoplay" />
        ) : (
          <div className="demo-idle">{running ? "Loading first race…" : "Paused."}</div>
        )}
      </div>

      <p className="sub demo-status">
        <span className={running ? "good" : "muted"}>●</span> {status}
        {round && <> · <a href={playerSrc!} target="_blank" rel="noreferrer">open in new tab ↗</a></>}
      </p>
    </div>
  );
}
