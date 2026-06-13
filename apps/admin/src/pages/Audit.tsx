import { useState } from "react";
import { API_BASE } from "../api";
import type { AuditResponse } from "../api";
import { useFetch } from "../hooks";
import { BackendError } from "../components";

const TYPES = ["", "round_generated", "round_reserved", "seed_revealed", "pool_activated", "content_published"];

export function Audit() {
  const [type, setType] = useState("");
  const q = `/admin/audit?limit=150${type ? `&type=${type}` : ""}`;
  const { data, error, loading } = useFetch<AuditResponse>(q, q);

  return (
    <div>
      <h1>Audit Log</h1>
      <p className="sub">Tamper-evident, hash-chained log of every significant operation (spec 08 module 7 / spec 09).</p>

      <div className="row" style={{ alignItems: "center", marginBottom: 14 }}>
        <label className="muted">Event type:&nbsp;
          <select value={type} onChange={(e) => setType(e.target.value)} style={{ background: "var(--panel2)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 6, padding: "6px 8px" }}>
            {TYPES.map((t) => <option key={t} value={t}>{t || "all"}</option>)}
          </select>
        </label>
        {data && <span className={data.intact ? "good" : "bad"}>chain {data.intact ? "intact ✓" : "BROKEN ✗"} · {data.length} entries</span>}
        <a href={`${API_BASE}/admin/audit/export.csv`} className="grow" style={{ textAlign: "right" }}>Export CSV ↓</a>
      </div>

      {loading && <p className="spinner">Loading…</p>}
      {error && <BackendError error={error} />}
      {data && (
        <div className="panel">
          <table>
            <thead><tr><th>Seq</th><th>At</th><th>Type</th><th>Data</th><th>Hash</th></tr></thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e.seq}>
                  <td>{e.seq}</td>
                  <td className="muted mono" style={{ fontSize: 11 }}>{e.at}</td>
                  <td><span className="badge role">{e.type}</span></td>
                  <td className="mono" style={{ fontSize: 11, maxWidth: 380, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{JSON.stringify(e.data)}</td>
                  <td className="mono muted" style={{ fontSize: 11 }}>{e.hash.replace("sha256:", "").slice(0, 12)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
