import { useEffect, useState } from "react";
import { api, apiSend } from "../api";
import type { PoolCard, PoolValidation } from "../api";
import { useFetch } from "../hooks";
import { Badge, BackendError, Stat } from "../components";

interface EligibleBall { id: string; name: string; status: string; tint: string; source: "fixture" | "published" }
interface RosterData { poolId: string; ballCount: number; roster: string[]; eligible: EligibleBall[] }

export function Pools() {
  const { data, error, loading } = useFetch<{ pools: PoolCard[] }>("/admin/pools");
  return (
    <div>
      <h1>Content Pools</h1>
      <p className="sub">Each pool's track-generation config + an on-demand test-validation (trackgen → fairness → odds).</p>
      {loading && <p className="spinner">Loading…</p>}
      {error && <BackendError error={error} />}
      {data?.pools.map((p) => <PoolRow key={p.id} p={p} />)}
    </div>
  );
}

function PoolRow({ p }: { p: PoolCard }) {
  const [v, setV] = useState<PoolValidation | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const validate = async (): Promise<void> => {
    setBusy(true);
    setErr(null);
    try {
      setV(await api<PoolValidation>(`/admin/pools/${p.id}/validate?runs=40`));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const g = p.trackGenerationConfig;
  return (
    <div className="panel" style={{ marginBottom: 16 }}>
      <div className="row">
        <div className="grow">
          <strong>{p.name}</strong> <span className="mono muted">{p.id}</span> <Badge s={p.status} />
          <div className="kv" style={{ marginTop: 10 }}>
            <span className="key">Balls</span><span>{p.ballCount}</span>
            <span className="key">Segments</span><span className="mono">{p.segments.join(", ")}</span>
            <span className="key">Ready buffer</span><span>{p.ready}</span>
            <span className="key">Generation</span><span>{g.minSegments}–{g.maxSegments} segs · target {(g.targetDurationMs / 1000).toFixed(0)}s · chaos {g.targetChaosLevel}</span>
          </div>
        </div>
        <button onClick={validate} disabled={busy}>{busy ? "Validating…" : "Validate (40 runs)"}</button>
      </div>
      {err && <div className="err" style={{ marginTop: 12 }}>{err}</div>}
      {v && <ValidationResult v={v} />}
      <RosterEditor poolId={p.id} />
    </div>
  );
}

// Race-roster editor (msg 2549): pick which balls — fixtures + PUBLISHED authored balls —
// race in this pool. Cosmetic only (physics identical, ADR-004), so fairness is unaffected;
// saving regenerates the ready buffer so the change shows up immediately.
function RosterEditor({ poolId }: { poolId: string }) {
  const [reload, setReload] = useState(0);
  const { data, error } = useFetch<RosterData>(`/admin/pools/${poolId}/roster`, `${poolId}:${reload}`);
  const [picks, setPicks] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { if (data) setPicks(data.roster.slice()); }, [data]);

  if (error) return null; // older backend without the endpoint — hide quietly
  if (!data || !picks) return null;

  const byId = new Map(data.eligible.map((e) => [e.id, e]));
  const publishedCount = data.eligible.filter((e) => e.source === "published").length;
  const dirty = picks.join("|") !== data.roster.join("|");
  const setSlot = (i: number, id: string): void => { setMsg(null); setErr(null); setPicks((p) => p!.map((x, j) => (j === i ? id : x))); };

  const save = async (): Promise<void> => {
    setBusy(true); setMsg(null); setErr(null);
    try {
      const r = await apiSend<{ regenerated: number }>(`/admin/pools/${poolId}/roster`, "PUT", { balls: picks });
      setMsg(`Saved · regenerated ${r.regenerated} ready round${r.regenerated === 1 ? "" : "s"} with the new roster.`);
      setReload((n) => n + 1);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const resetDefaults = async (): Promise<void> => {
    setBusy(true); setMsg(null); setErr(null);
    try {
      const r = await apiSend<{ regenerated: number }>(`/admin/pools/${poolId}/roster`, "DELETE");
      setMsg(`Reset to the default balls · regenerated ${r.regenerated} round${r.regenerated === 1 ? "" : "s"}.`);
      setReload((n) => n + 1);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ marginTop: 16 }}>
      <h2 style={{ marginBottom: 6 }}>Race roster
        <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}> · which {data.ballCount} balls race · cosmetic only, fairness unaffected</span>
      </h2>
      <div className="panel">
        <div className="rostergrid">
          {picks.map((id, i) => {
            const e = byId.get(id);
            return (
              <div key={i} className="rosterslot">
                <span className="rosternum">{i + 1}</span>
                <span className="swatch" style={{ background: e?.tint ?? "#444" }} />
                <select value={id} onChange={(ev) => setSlot(i, ev.target.value)}>
                  {!e && <option value={id}>{id} (missing)</option>}
                  <optgroup label="Fixtures">
                    {data.eligible.filter((x) => x.source === "fixture").map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </optgroup>
                  {publishedCount > 0 && (
                    <optgroup label="Published (custom)">
                      {data.eligible.filter((x) => x.source === "published").map((x) => <option key={x.id} value={x.id}>★ {x.name}</option>)}
                    </optgroup>
                  )}
                </select>
              </div>
            );
          })}
        </div>
        <div className="inline" style={{ marginTop: 12, gap: 10, alignItems: "center" }}>
          <button onClick={save} disabled={busy || !dirty}>{busy ? "Saving + regenerating…" : "Save roster & regenerate buffer"}</button>
          {dirty && <button className="ghost sm" onClick={() => setPicks(data.roster.slice())} disabled={busy}>Undo</button>}
          <button className="ghost sm" onClick={resetDefaults} disabled={busy} title="drop the override → race the default fixture balls">Reset to defaults</button>
          {publishedCount === 0 && <span className="muted" style={{ fontSize: 12 }}>Publish a ball on the <a href="#/balls">Balls</a> page to add custom skins here.</span>}
        </div>
        {msg && <div className="good" style={{ marginTop: 10, fontSize: 13 }}>✓ {msg}</div>}
        {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
      </div>
    </div>
  );
}

function ValidationResult({ v }: { v: PoolValidation }) {
  return (
    <div style={{ marginTop: 14 }}>
      {v.fairness && (
        <>
          <h2>Fairness <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>· {v.runs} runs · {v.generated ? `generated: ${v.segmentIds.join(" → ")}` : "demo course"}</span></h2>
          <div className="cards">
            <Stat k="Flow rate" v={(v.fairness.flowRate * 100).toFixed(1) + "%"} small good={v.fairness.flowRate >= 0.999} bad={v.fairness.flowRate < 0.999} />
            <Stat k="Bias index" v={v.fairness.biasIndex.toFixed(2) + "×"} small good={v.fairness.biasIndex <= 1.8} bad={v.fairness.biasIndex > 2.5} />
            <Stat k="Every ball wins" v={v.fairness.everyBallWins ? "yes" : "no"} small good={v.fairness.everyBallWins} bad={!v.fairness.everyBallWins} />
            <Stat k="Avg duration" v={(v.fairness.avgDurationMs / 1000).toFixed(1) + "s"} small />
            <Stat k="Verdict" v={v.fairness.passed ? "PASS" : "review"} small good={v.fairness.passed} bad={!v.fairness.passed} />
          </div>
          {v.fairness.reasons.length > 0 && <p className="warn" style={{ marginTop: 8 }}>⚠ {v.fairness.reasons.join("; ")}</p>}
        </>
      )}
      <h2>Winner market <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>· RTP {(v.odds.rtp * 100).toFixed(0)}% · cap {v.odds.maxMultiplier}×</span></h2>
      <div className="panel">
        <table>
          <thead><tr><th>Ball</th><th>P(win)</th><th>Multiplier</th><th>EV</th></tr></thead>
          <tbody>
            {v.odds.winner.map((m) => {
              const capped = m.multiplier >= v.odds.maxMultiplier;
              return (
                <tr key={m.ballId}>
                  <td>#{m.ballId}</td>
                  <td>{(m.probability * 100).toFixed(1)}%</td>
                  <td className={capped ? "warn" : ""}>{m.multiplier.toFixed(2)}×{capped ? " (capped)" : ""}</td>
                  <td className={m.ev < v.odds.rtp - 0.001 ? "warn" : "good"}>{(m.ev * 100).toFixed(0)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
