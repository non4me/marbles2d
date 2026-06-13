import { useState } from "react";
import type { CourseDesc, Recording } from "@marbles-race/core";
import type { VerifyResult } from "@marbles-race/verifier";
import { api, apiPost } from "../api";
import type { RoundDetail, RoundRow } from "../api";
import { useFetch } from "../hooks";
import { Badge, BackendError } from "../components";

export function Rounds({ id }: { id?: string }) {
  return id ? <RoundView id={id} /> : <RoundList />;
}

function RoundList() {
  const { data, error, loading } = useFetch<{ rounds: RoundRow[]; total: number }>("/admin/rounds?limit=80");
  return (
    <div>
      <h1>Rounds</h1>
      <p className="sub">Round history for incident review + provably-fair verification (spec 08 module 6).</p>
      {loading && <p className="spinner">Loading…</p>}
      {error && <BackendError error={error} />}
      {data && (
        <div className="panel">
          <table>
            <thead><tr><th>Round</th><th>Pool</th><th>Status</th><th>Winner</th><th>Course</th><th>Revealed</th><th>Replay</th></tr></thead>
            <tbody>
              {data.rounds.map((r) => (
                <tr key={r.roundId} className="click" onClick={() => { window.location.hash = `#/rounds/${encodeURIComponent(r.roundId)}`; }}>
                  <td className="mono">{r.roundId}</td>
                  <td className="muted">{r.poolId}</td>
                  <td><Badge s={r.status} /></td>
                  <td>#{r.winner}</td>
                  <td className="mono muted">{r.courseId}</td>
                  <td>{r.revealed ? <span className="good">✓</span> : <span className="muted">withheld</span>}</td>
                  <td><a href={`/play/?roundId=${encodeURIComponent(r.roundId)}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>▶ Watch</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface VerifyMsg { ok: boolean; result?: VerifyResult; error?: string }

function RoundView({ id }: { id: string }) {
  const [reload, setReload] = useState(0);
  const { data, error, loading } = useFetch<RoundDetail>(`/admin/rounds/${id}`, `${id}:${reload}`);
  const [busy, setBusy] = useState<"reveal" | "verify" | null>(null);
  const [verify, setVerify] = useState<VerifyMsg | null>(null);
  const [actErr, setActErr] = useState<string | null>(null);

  const doReveal = async (): Promise<void> => {
    setBusy("reveal");
    setActErr(null);
    try { await apiPost(`/rounds/${id}/reveal`); setReload((n) => n + 1); }
    catch (e) { setActErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const doVerify = async (): Promise<void> => {
    setBusy("verify");
    setVerify(null);
    setActErr(null);
    try {
      const { course } = await api<{ course: CourseDesc }>(`/admin/rounds/${id}/course`);
      const recording = await api<Recording>(`/rounds/${id}/recording`);
      const worker = new Worker(new URL("../workers/verifyRound.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (e: MessageEvent<VerifyMsg>): void => { setBusy(null); setVerify(e.data); worker.terminate(); };
      worker.postMessage({ course, recording });
    } catch (e) {
      setBusy(null);
      setActErr(e instanceof Error ? e.message : String(e));
    }
  };

  const pf = data?.provablyFair;
  const revealed = !!pf?.serverSeed;

  return (
    <div>
      <p className="sub"><a href="#/rounds">← Rounds</a></p>
      {loading && <p className="spinner">Loading…</p>}
      {error && <BackendError error={error} />}
      {data && pf && (
        <>
          <h1 className="mono" style={{ fontSize: 18 }}>{data.roundId}</h1>
          <p className="sub">{data.poolId} · <Badge s={data.status} /> · {data.framesCount} frames · {data.eventsCount} events · core {data.coreVersion}</p>

          <div className="row">
            <div className="grow panel">
              <h2 style={{ marginTop: 0 }}>Result</h2>
              <div className="kv">
                <span className="key">Finish order</span><span className="mono">{data.result.order.map((b) => `#${b}`).join(" → ")}</span>
                <span className="key">Finish times</span><span className="mono muted">{data.result.finishTimesMs.map((t) => (t / 1000).toFixed(2) + "s").join(", ")}</span>
                <span className="key">Course</span><span className="mono">{data.course.id}</span>
              </div>
            </div>
            <div className="grow panel">
              <h2 style={{ marginTop: 0 }}>Provably fair</h2>
              <div className="kv">
                <span className="key">Commitment</span><span className="mono" style={{ wordBreak: "break-all" }}>{pf.commitment}</span>
                <span className="key">Client seed</span><span className="mono">{pf.clientSeed}</span>
                <span className="key">Nonce</span><span>{pf.nonce}</span>
                <span className="key">Server seed</span><span className="mono" style={{ wordBreak: "break-all" }}>{pf.serverSeed ?? <span className="muted">withheld until reveal</span>}</span>
                <span className="key">Chain anchor</span><span className="mono" style={{ wordBreak: "break-all" }}>{data.chainAnchor}</span>
              </div>
            </div>
          </div>

          <div style={{ marginTop: 16 }}>
            <a href={`/play/?roundId=${encodeURIComponent(data.roundId)}`} target="_blank" rel="noreferrer" style={{ marginRight: 10 }}><button>▶ Watch replay</button></a>
            {!revealed && <button onClick={doReveal} disabled={busy !== null} className="ghost">{busy === "reveal" ? "Revealing…" : "Reveal server seed"}</button>}
            <button onClick={doVerify} disabled={busy !== null || !revealed} style={{ marginLeft: revealed ? 0 : 10 }}>
              {busy === "verify" ? "Verifying in browser…" : "Verify Now (client-side)"}
            </button>
            {!revealed && <span className="muted" style={{ marginLeft: 10, fontSize: 12 }}>reveal the seed first to enable verification</span>}
          </div>
          {actErr && <div className="err" style={{ marginTop: 12 }}>{actErr}</div>}

          {verify && <VerifyReport msg={verify} />}
        </>
      )}
    </div>
  );
}

function VerifyReport({ msg }: { msg: VerifyMsg }) {
  if (!msg.ok || !msg.result) return <div className="err" style={{ marginTop: 16 }}>Verification error: {msg.error}</div>;
  const r = msg.result;
  return (
    <div style={{ marginTop: 18 }}>
      <h2>Verification — {r.ok ? <span className="good">✓ VERIFIED</span> : <span className="bad">✗ MISMATCH</span>}</h2>
      <div className="panel">
        <ul className="checklist">
          {r.checks.map((c) => (
            <li key={c.name}>
              {c.ok ? <span className="good">✓</span> : <span className="bad">✗</span>} {c.name}
              {c.detail && <span className="muted mono" style={{ marginLeft: 8, fontSize: 11 }}>{c.detail}</span>}
            </li>
          ))}
        </ul>
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>Re-derived from the revealed seed by the open-source verifier, running entirely in your browser (a Web Worker) — same code an external auditor runs.</p>
    </div>
  );
}
