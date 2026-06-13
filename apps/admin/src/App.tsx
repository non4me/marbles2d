import { useEffect, useState } from "react";
import { Dashboard } from "./pages/Dashboard";
import { Segments } from "./pages/Segments";
import { Balls } from "./pages/Balls";
import { Pools } from "./pages/Pools";
import { Rounds } from "./pages/Rounds";
import { Audit } from "./pages/Audit";
import { Demo } from "./pages/Demo";

const NAV: ReadonlyArray<readonly [string, string]> = [
  ["#/", "Dashboard"],
  ["#/demo", "Demo"],
  ["#/segments", "Segments"],
  ["#/balls", "Balls"],
  ["#/pools", "Content Pools"],
  ["#/rounds", "Rounds"],
  ["#/audit", "Audit Log"],
];

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash || "#/");
  useEffect(() => {
    const on = (): void => setHash(window.location.hash || "#/");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const seg = hash.replace(/^#/, "").split("/").filter(Boolean); // ["segments","<id>"]
  const top = "/" + (seg[0] ?? "");

  let page;
  if (seg[0] === "demo") page = <Demo />;
  else if (seg[0] === "segments") page = <Segments id={seg[1]} />;
  else if (seg[0] === "balls") page = <Balls id={seg[1]} />;
  else if (seg[0] === "pools") page = <Pools />;
  else if (seg[0] === "rounds") page = <Rounds id={seg[1]} />;
  else if (seg[0] === "audit") page = <Audit />;
  else page = <Dashboard />;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">Marbles Race<small>Admin · spec 08</small></div>
        <nav className="nav">
          {NAV.map(([href, label]) => {
            const active = top === href.replace(/^#/, "");
            return <a key={href} href={href} className={active ? "active" : ""}>{label}</a>;
          })}
        </nav>
      </aside>
      <main className="main">{page}</main>
    </div>
  );
}
