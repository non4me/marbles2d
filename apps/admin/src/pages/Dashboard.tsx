import { useFetch } from "../hooks";
import type { Overview } from "../api";
import { Badge, BackendError, Stat } from "../components";

export function Dashboard() {
  const { data, error, loading } = useFetch<Overview>("/admin/overview");
  return (
    <div>
      <div className="demo-head">
        <div>
          <h1 style={{ margin: 0 }}>Dashboard</h1>
          <p className="sub" style={{ margin: "2px 0 0" }}>Operational status, content health, and audit integrity in one glance.</p>
        </div>
        <a href="#/demo"><button className="demo-cta">▶ Demo — infinite race cycle</button></a>
      </div>
      {loading && <p className="spinner">Loading…</p>}
      {error && <BackendError error={error} />}
      {data && (
        <>
          <div className="cards">
            <Stat k="Active pools" v={data.pools.filter((p) => p.status === "active").length} />
            <Stat k="Rounds (total)" v={data.rounds.total} />
            <Stat k="Ready buffer" v={data.rounds.byStatus.ready ?? 0} />
            <Stat k="Settled" v={data.rounds.byStatus.settled ?? 0} />
            <Stat k="Segments" v={data.content.segments} />
            <Stat k="Draft segments" v={data.content.drafts} />
            <Stat k="Audit entries" v={data.audit.length} />
            <Stat k="Audit chain" v={data.audit.intact ? "intact" : "BROKEN"} small good={data.audit.intact} bad={!data.audit.intact} />
          </div>

          <h2>Pools</h2>
          <div className="panel">
            <table>
              <thead><tr><th>Pool</th><th>Status</th><th>Balls</th><th>Segments</th></tr></thead>
              <tbody>
                {data.pools.map((p) => (
                  <tr key={p.id}>
                    <td>{p.name} <span className="mono muted">{p.id}</span></td>
                    <td><Badge s={p.status} /></td>
                    <td>{p.ballCount}</td>
                    <td>{p.segments}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
