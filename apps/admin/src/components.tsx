// Shared presentational bits.

export function Stat({ k, v, small, good, bad }: { k: string; v: number | string; small?: boolean; good?: boolean; bad?: boolean }) {
  const cls = "v" + (small ? " small" : "") + (good ? " good" : "") + (bad ? " bad" : "");
  return (
    <div className="card">
      <div className="k">{k}</div>
      <div className={cls}>{v}</div>
    </div>
  );
}

export function Badge({ s }: { s: string }) {
  return <span className={"badge " + s}>{s}</span>;
}

export function BackendError({ error }: { error: string }) {
  return (
    <div className="err">
      Backend unreachable: {error}
      <br />
      <span className="muted">Run the backend on :4318 — <span className="pill">cd apps/backend &amp;&amp; npx tsx src/main.ts</span> (set <span className="pill">VITE_API_BASE</span> for another host).</span>
    </div>
  );
}
