import { useEffect, useRef, useState } from "react";
import type { TrackSegment } from "@marbles-race/core";
import { useFetch } from "../hooks";
import type { SegmentCard } from "../api";
import { Badge, BackendError, Stat } from "../components";
import { drawSegment } from "../segmentRender";

export function Segments({ id }: { id?: string }) {
  return id ? <SegmentDetail id={id} /> : <SegmentCatalog />;
}

function SegmentCatalog() {
  const { data, error, loading } = useFetch<{ segments: SegmentCard[] }>("/admin/segments");
  return (
    <div>
      <h1>Segments</h1>
      <p className="sub">Track-segment catalog. Open one to preview its geometry and run the in-browser validator.</p>
      {loading && <p className="spinner">Loading…</p>}
      {error && <BackendError error={error} />}
      {data && (
        <div className="panel">
          <table>
            <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Chaos</th><th>Themes</th><th>Colliders</th><th>Validated</th></tr></thead>
            <tbody>
              {data.segments.map((s) => (
                <tr key={s.id} className="click" onClick={() => { window.location.hash = `#/segments/${s.id}`; }}>
                  <td>{s.name} <span className="mono muted">{s.id}</span></td>
                  <td><span className="badge role">{s.role}</span></td>
                  <td><Badge s={s.status} /></td>
                  <td>{s.chaosLevel}</td>
                  <td className="muted">{s.themes.join(", ")}</td>
                  <td>{s.colliderCount}{s.obstacleCount ? ` +${s.obstacleCount} obs` : ""}</td>
                  <td>{s.validated ? <span className="good">✓</span> : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface ValidatorMsg { ok: boolean; result?: SegmentDistribution; ms?: number; error?: string }
interface SegmentDistribution {
  passed: boolean; simulations: number; completionRate: number;
  outDistribution: Record<string, number>; expectedDistribution: Record<string, number>;
  durationP50Ms: number; durationP95Ms: number; durationOk: boolean;
  passedChecks: string[]; failedChecks: string[];
}

function SegmentDetail({ id }: { id: string }) {
  const { data: seg, error, loading } = useFetch<TrackSegment>(`/admin/segments/${id}`, id);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [busy, setBusy] = useState(false);
  const [val, setVal] = useState<ValidatorMsg | null>(null);

  useEffect(() => {
    if (seg && canvasRef.current) drawSegment(canvasRef.current, seg);
  }, [seg]);

  const runValidation = (): void => {
    if (!seg) return;
    setBusy(true);
    setVal(null);
    const worker = new Worker(new URL("../workers/validateSegment.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<ValidatorMsg>): void => { setBusy(false); setVal(e.data); worker.terminate(); };
    worker.postMessage({ segment: seg, simulations: 300 });
  };

  return (
    <div>
      <p className="sub"><a href="#/segments">← Segments</a></p>
      {loading && <p className="spinner">Loading…</p>}
      {error && <BackendError error={error} />}
      {seg && (
        <>
          <h1>{seg.name} <span className="mono muted" style={{ fontSize: 13 }}>{seg.id} v{seg.version}</span></h1>
          <p className="sub">{seg.description}</p>
          <div className="row">
            <div>
              <canvas ref={canvasRef} className="segcanvas" width={300} height={Math.round(300 * seg.bounds.height / seg.bounds.width)} />
            </div>
            <div className="grow">
              <div className="kv">
                <span className="key">Role</span><span><span className="badge role">{seg.tags.role ?? "middle"}</span></span>
                <span className="key">Status</span><span><Badge s={seg.status} /></span>
                <span className="key">Bounds</span><span>{seg.bounds.width} × {seg.bounds.height}</span>
                <span className="key">Chaos / difficulty</span><span>{seg.tags.chaosLevel} / {seg.tags.difficulty}</span>
                <span className="key">Duration est.</span><span>{seg.tags.durationEstimateMs} ms</span>
                <span className="key">Themes</span><span className="muted">{seg.tags.themes.join(", ")}</span>
                <span className="key">Colliders</span><span>{seg.geometry.staticColliders.length}</span>
                <span className="key">Obstacles</span><span>{seg.obstacles.length}</span>
                <span className="key">In ports</span><span className="mono">{seg.ports.in.map((p) => p.id).join(", ")}</span>
                <span className="key">Out ports</span><span className="mono">{seg.ports.out.map((p) => p.id).join(", ")}</span>
              </div>
              <div style={{ marginTop: 16 }}>
                <button onClick={runValidation} disabled={busy}>{busy ? "Simulating 300 solo runs…" : "Run validation (in-browser)"}</button>
                <span className="muted" style={{ marginLeft: 10, fontSize: 12 }}>same core validator as CI · runs in a Web Worker</span>
              </div>
            </div>
          </div>

          {val && <ValidationReport msg={val} />}
        </>
      )}
    </div>
  );
}

function ValidationReport({ msg }: { msg: ValidatorMsg }) {
  if (!msg.ok || !msg.result) return <div className="err" style={{ marginTop: 16 }}>Validation failed: {msg.error}</div>;
  const r = msg.result;
  return (
    <div style={{ marginTop: 18 }}>
      <h2>Validation results <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>· {r.simulations} runs · {msg.ms?.toFixed(0)} ms</span></h2>
      <div className="cards">
        <Stat k="Completion" v={(r.completionRate * 100).toFixed(2) + "%"} small good={r.completionRate >= 0.99} bad={r.completionRate < 0.99} />
        <Stat k="Duration p50" v={(r.durationP50Ms / 1000).toFixed(2) + "s"} small />
        <Stat k="Duration p95" v={(r.durationP95Ms / 1000).toFixed(2) + "s"} small />
        <Stat k="Verdict" v={r.passed ? "PASS" : "FAIL"} small good={r.passed} bad={!r.passed} />
      </div>
      <h2>Out distribution</h2>
      <div className="panel">
        <table>
          <thead><tr><th>Out port</th><th>Empirical</th><th>Target weight</th></tr></thead>
          <tbody>
            {Object.keys(r.outDistribution).map((k) => (
              <tr key={k}>
                <td className="mono">{k}</td>
                <td>{(r.outDistribution[k]! * 100).toFixed(1)}%</td>
                <td className="muted">{(r.expectedDistribution[k]! * 100).toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
