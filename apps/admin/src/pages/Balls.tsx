import { useEffect, useRef, useState } from "react";
import type { BallDef, BallLayer } from "@marbles-race/core";
import { api, apiPost, apiSend, type BallCard } from "../api";
import { useFetch } from "../hooks";
import { Badge, BackendError } from "../components";
import { drawBall } from "../ballRender";

export function Balls({ id }: { id?: string }) {
  return id ? <BallEditor id={id} /> : <BallCatalog />;
}

// ---- catalog ---------------------------------------------------------------

// status → user-facing label/order (msg 2551): published = active/raceable, archived = disabled.
const STATUS_LABEL: Record<string, string> = { published: "Active", draft: "Draft", archived: "Disabled", deprecated: "Deprecated" };
const statusKey = (s: string): string => STATUS_LABEL[s] ?? s;

function BallCatalog() {
  const { data, error, loading } = useFetch<{ balls: BallCard[] }>("/admin/balls");
  const [q, setQ] = useState("");
  const [collection, setCollection] = useState("");
  const [tag, setTag] = useState("");
  const [status, setStatus] = useState("");
  const [groupBy, setGroupBy] = useState<"none" | "collection" | "status">("none");

  const balls = data?.balls ?? [];
  const collections = [...new Set(balls.map((b) => b.collection).filter((c): c is string => !!c))].sort();
  const tags = [...new Set(balls.flatMap((b) => b.tags ?? []))].sort();
  const filtered = balls.filter((b) =>
    (!q || b.name.toLowerCase().includes(q.toLowerCase()) || b.id.toLowerCase().includes(q.toLowerCase())) &&
    (!collection || b.collection === collection) &&
    (!tag || (b.tags ?? []).includes(tag)) &&
    (!status || b.status === status));

  // group the filtered set (or a single "all" bucket) for rendering.
  const groups = new Map<string, BallCard[]>();
  for (const b of filtered) {
    const key = groupBy === "collection" ? (b.collection ?? "— no collection —")
      : groupBy === "status" ? statusKey(b.status) : "All balls";
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(b);
  }

  return (
    <div>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h1>Balls</h1>
          <p className="sub">Cosmetic ball-def catalog. Physics is identical for every ball (ADR-004) — the editor styles the look, not the play.</p>
        </div>
        <a href="#/balls/_new"><button>+ New ball</button></a>
      </div>
      {loading && <p className="spinner">Loading…</p>}
      {error && <BackendError error={error} />}
      {data && (
        <>
          <div className="filterbar">
            <input type="text" placeholder="search name / id…" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 160 }} />
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="published">Active</option>
              <option value="draft">Draft</option>
              <option value="archived">Disabled</option>
            </select>
            <select value={collection} onChange={(e) => setCollection(e.target.value)} disabled={!collections.length}>
              <option value="">All collections</option>
              {collections.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={tag} onChange={(e) => setTag(e.target.value)} disabled={!tags.length}>
              <option value="">All tags</option>
              {tags.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <span className="muted" style={{ fontSize: 12, marginLeft: "auto" }}>group by</span>
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}>
              <option value="none">none</option>
              <option value="collection">collection</option>
              <option value="status">status</option>
            </select>
            <span className="muted" style={{ fontSize: 12 }}>{filtered.length}/{balls.length}</span>
          </div>
          {[...groups.entries()].map(([name, cards]) => (
            <div key={name}>
              {groupBy !== "none" && <h2 style={{ marginBottom: 8 }}>{name} <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>· {cards.length}</span></h2>}
              <div className="ballgrid">{cards.map((b) => <BallTile key={b.id} card={b} />)}</div>
            </div>
          ))}
          {!filtered.length && <p className="muted" style={{ marginTop: 16 }}>No balls match these filters.</p>}
        </>
      )}
    </div>
  );
}

// status pill for an authored ball: Active (published) / Draft / Disabled (archived).
function StatusBadge({ status }: { status: string }) {
  const cls = status === "published" ? "published" : status === "archived" ? "bad" : "draft";
  return <span className={"badge " + cls}>{statusKey(status).toLowerCase()}</span>;
}

function BallTile({ card }: { card: BallCard }) {
  const { data: def } = useFetch<BallDef>(`/admin/balls/${card.id}`, card.id);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (def && ref.current) drawBall(ref.current, def, { trail: false }); }, [def]);
  const disabled = card.status === "archived";
  return (
    <div className="balltile" style={disabled ? { opacity: 0.5 } : undefined} onClick={() => { window.location.hash = `#/balls/${card.id}`; }}>
      <canvas ref={ref} width={120} height={120} />
      <div className="nm">{card.name} {card.source === "draft" && <StatusBadge status={card.status} />}</div>
      <div className="id">{card.id}</div>
      <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
        {card.collection ? card.collection + " · " : ""}{card.layers} layers · {card.license}
      </div>
    </div>
  );
}

// ---- editor ----------------------------------------------------------------

// Authorable STATIC layer types only — dynamic/scene effects (glow) are applied at
// render-time inside the scene, not baked into the ball def.
const LAYER_TYPES: BallLayer["type"][] = ["base", "pattern", "stripe", "icon", "text", "shine", "sparkle"];
const LICENSES = ["original", "public_domain", "cc0", "licensed:"];
// layers whose element can be POSITIONED (offsetX/offsetY) and (most) SIZED (msg 2552).
const PLACEABLE = new Set<BallLayer["type"]>(["stripe", "icon", "sparkle", "text"]);
const SIZABLE = new Set<BallLayer["type"]>(["icon", "sparkle", "text"]);

// assetId presets per layer type — advertised in the editor combobox and rendered
// by ballRender.ts. Keep in sync with drawPattern/drawStripe/drawSparkle there.
const ASSET_PRESETS: Record<BallLayer["type"], string[]> = {
  base: ["sphere_v1"],
  pattern: ["solid_fill", "dots", "stars", "checker", "rings", "swirl", "gradient_vertical", "gradient_horizontal", "halves_horizontal", "halves_vertical", "diagonal"],
  stripe: ["stripe_horizontal_top", "stripe_horizontal_middle", "stripe_horizontal_bottom", "stripe_vertical_left", "stripe_vertical_middle", "stripe_vertical_right", "stripe_diagonal"],
  icon: ["★", "⭐", "♦", "●", "▲", "🔥", "⚡", "🌀", "👑"],
  text: [],
  shine: ["highlight_topleft"],
  sparkle: ["sparkle_default", "sparkle_dense", "sparkle_corners", "sparkle_ring", "sparkle_scatter", "sparkle_burst"],
};
const DEFAULT_ASSET: Record<BallLayer["type"], string> = {
  base: "sphere_v1", pattern: "solid_fill", stripe: "stripe_horizontal_middle",
  icon: "★", text: "", shine: "highlight_topleft", sparkle: "sparkle_default",
};
const DEFAULT_TINT: Record<BallLayer["type"], string> = {
  base: "#ffffff", pattern: "#5a9bff", stripe: "#ffd23f", icon: "#ffffff",
  text: "#ffffff", shine: "#ffffff", sparkle: "#ffffff",
};
function makeLayer(type: BallLayer["type"]): BallLayer {
  const l: BallLayer = { type, tint: DEFAULT_TINT[type] };
  if (type === "base") l.shape = DEFAULT_ASSET[type];
  else if (type === "text") { l.text = "GO"; l.size = 0.55; }
  else l.assetId = DEFAULT_ASSET[type];
  if (type === "shine") l.opacity = 0.6;
  if (SIZABLE.has(type) && type !== "text") l.size = 1;
  return l;
}

function newTemplate(): BallDef {
  return {
    // a UNIQUE id per new ball — a fixed id made every "new" ball overwrite the previous
    // draft, so several creates collapsed to one (msg 2549). Editable in the form below.
    id: `ball_custom_${Date.now().toString(36)}`, version: 1, status: "draft", name: "Custom ball",
    layers: [
      { type: "base", shape: "sphere_v1", tint: "#ffffff" },
      { type: "pattern", assetId: "solid_fill", tint: "#5a9bff" },
      { type: "shine", assetId: "highlight_topleft", opacity: 0.6 },
    ],
    trail: { particleAssetId: "spark_default", tint: "#5a9bff", density: 1 },
    physicsOverride: null,
    metadata: { license: "original", tags: ["custom"] },
    createdAt: new Date().toISOString(),
  };
}

interface ValMsg { ok: boolean; result?: { ok: boolean; errors: { path: string; message: string }[] }; ms?: number; error?: string }

function BallEditor({ id }: { id: string }) {
  const isNew = id === "_new";
  const [def, setDef] = useState<BallDef | null>(isNew ? newTemplate() : null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [val, setVal] = useState<ValMsg | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [trail, setTrail] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const raceRef = useRef<HTMLCanvasElement>(null);
  // the catalog tells us whether this ball is AUTHORED (publishable) vs a base fixture.
  const { data: catalog } = useFetch<{ balls: BallCard[] }>("/admin/balls", isNew ? "_new" : id);
  const authored = !isNew && !!catalog?.balls.find((b) => b.id === id)?.editable;

  useEffect(() => {
    if (isNew) return;
    let live = true;
    api<BallDef>(`/admin/balls/${id}`).then((d) => { if (live) setDef(d); }, (e) => { if (live) setLoadErr(String(e instanceof Error ? e.message : e)); });
    return () => { live = false; };
  }, [id, isNew]);

  useEffect(() => { if (def && canvasRef.current) drawBall(canvasRef.current, def, { trail }); }, [def, trail]);

  // small "as in race" preview: the same design at race scale with the big race number
  // overlaid (matches apps/player/ballRender) — so the designer sees the in-race marble.
  useEffect(() => {
    const c = raceRef.current;
    if (!def || !c) return;
    drawBall(c, def, { trail: false });
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const W = c.width, R = W * 0.34;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = `900 ${Math.round(R * 1.05)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.lineJoin = "round"; ctx.lineWidth = W * 0.06;
    ctx.strokeStyle = "rgba(0,0,0,0.85)"; ctx.strokeText("5", W / 2, W / 2 + R * 0.06);
    ctx.fillStyle = "#ffffff"; ctx.fillText("5", W / 2, W / 2 + R * 0.06);
  }, [def]);

  if (loadErr) return <div><p className="sub"><a href="#/balls">← Balls</a></p><BackendError error={loadErr} /></div>;
  if (!def) return <p className="spinner">Loading…</p>;

  const update = (p: Partial<BallDef>): void => { setVal(null); setSaved(null); setDef({ ...def, ...p }); };
  const updateMeta = (p: Partial<BallDef["metadata"]>): void => update({ metadata: { ...def.metadata, ...p } });
  const setLayer = (i: number, p: Partial<BallLayer>): void => update({ layers: def.layers.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  const changeType = (i: number, type: BallLayer["type"]): void => {
    const prev = def.layers[i]!;
    const next = makeLayer(type);          // fresh default assetId/shape so it renders…
    if (prev.tint) next.tint = prev.tint;  // …but keep the colour/opacity the user picked
    if (prev.opacity !== undefined) next.opacity = prev.opacity;
    update({ layers: def.layers.map((l, j) => (j === i ? next : l)) });
  };
  const moveLayer = (i: number, d: -1 | 1): void => {
    const j = i + d; if (j < 0 || j >= def.layers.length) return;
    const ls = [...def.layers]; const t = ls[i]!; ls[i] = ls[j]!; ls[j] = t; update({ layers: ls });
  };
  const addLayer = (type: BallLayer["type"]): void => update({ layers: [...def.layers, makeLayer(type)] });
  const removeLayer = (i: number): void => update({ layers: def.layers.filter((_, j) => j !== i) });
  const hasBase = def.layers.some((l) => l.type === "base");

  const validate = (): void => {
    setBusy(true); setVal(null);
    const w = new Worker(new URL("../workers/validateBall.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<ValMsg>): void => { setBusy(false); setVal(e.data); w.terminate(); };
    w.postMessage(def);
  };

  const save = async (): Promise<void> => {
    setBusy(true); setVal(null); setSaved(null);
    try {
      await apiSend(`/admin/balls`, "POST", def);
      setSaved(def.id);
      if (isNew) window.location.hash = `#/balls/${def.id}`;
    } catch (e) {
      setVal({ ok: false, error: e instanceof Error ? e.message : String(e) });
    } finally { setBusy(false); }
  };

  const del = async (): Promise<void> => {
    setBusy(true);
    try { await apiSend(`/admin/balls/${def.id}`, "DELETE"); window.location.hash = "#/balls"; }
    catch (e) { setVal({ ok: false, error: e instanceof Error ? e.message : String(e) }); setBusy(false); }
  };

  // lifecycle transitions (msgs 2549/2551): draft → published (raceable) → archived (disabled).
  const transition = async (action: "publish" | "unpublish" | "disable", label: string): Promise<void> => {
    setBusy(true); setVal(null); setSaved(null);
    try {
      const { ball } = await apiPost<{ ball: BallDef }>(`/admin/balls/${def.id}/${action}`);
      setDef(ball); setSaved(`${label}: ${ball.id}`);
    } catch (e) { setVal({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };

  const exportJson = (): void => {
    const blob = new Blob([JSON.stringify(def, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${def.id}.json`; a.click();
    URL.revokeObjectURL(a.href);
  };

  const tints = (l: BallLayer): string => l.tint ?? "#ffffff";

  return (
    <div>
      <p className="sub"><a href="#/balls">← Balls</a></p>
      <h1>{isNew ? "New ball" : def.name} <span className="mono muted" style={{ fontSize: 13 }}>{def.id} v{def.version}</span> <Badge s={def.status} /></h1>
      <div className="row">
        {/* live preview */}
        <div>
          <canvas ref={canvasRef} className="ballcanvas" width={240} height={240} />
          <div className="inline" style={{ marginTop: 10, justifyContent: "center" }}>
            <label className="inline muted" style={{ fontSize: 12 }}>
              <input type="checkbox" checked={trail} onChange={(e) => setTrail(e.target.checked)} style={{ width: "auto" }} /> show trail
            </label>
          </div>
          <p className="muted" style={{ fontSize: 11, textAlign: "center", marginTop: 8, maxWidth: 240 }}>
            Live render of the layer stack — the same model the player draws.
          </p>
          <div className="inline" style={{ marginTop: 10, justifyContent: "center", gap: 10, alignItems: "center" }}>
            <canvas ref={raceRef} width={64} height={64} style={{ background: "#0a0c12", borderRadius: 8 }} />
            <span className="muted" style={{ fontSize: 11, maxWidth: 150 }}>as it looks in the race — true size + race number</span>
          </div>
        </div>

        {/* form */}
        <div className="grow" style={{ minWidth: 320 }}>
          <div className="field">
            <label>Name</label>
            <input type="text" value={def.name} onChange={(e) => update({ name: e.target.value })} />
          </div>
          <div className="row">
            <div className="field grow">
              <label>ID {!isNew && <span className="muted">(locked)</span>}</label>
              <input type="text" value={def.id} disabled={!isNew} onChange={(e) => update({ id: e.target.value })} />
            </div>
            <div className="field grow">
              <label>Collection</label>
              <input type="text" value={def.collection ?? ""} placeholder="(none)" onChange={(e) => update({ collection: e.target.value || undefined })} />
            </div>
          </div>
          <div className="row">
            <div className="field grow">
              <label>License</label>
              <select
                value={def.metadata.license.startsWith("licensed:") ? "licensed:" : def.metadata.license}
                onChange={(e) => updateMeta({ license: (e.target.value === "licensed:" ? "licensed:" : e.target.value) as BallDef["metadata"]["license"] })}
              >
                {LICENSES.map((l) => <option key={l} value={l}>{l === "licensed:" ? "licensed:… (needs ref)" : l}</option>)}
              </select>
            </div>
            {def.metadata.license.startsWith("licensed:") && (
              <div className="field grow">
                <label>License ref</label>
                <input type="text" value={def.metadata.license.slice("licensed:".length)} placeholder="contract-id"
                  onChange={(e) => updateMeta({ license: `licensed:${e.target.value}` })} />
              </div>
            )}
          </div>
          <div className="field">
            <label>Tags (comma-separated)</label>
            <input type="text" value={def.metadata.tags.join(", ")}
              onChange={(e) => updateMeta({ tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })} />
          </div>

          {/* physics lock — a teaching surface */}
          <div className="field">
            <label>Physics</label>
            <div className="pill">physicsOverride = null</div>
            <span className="muted" style={{ fontSize: 11, marginLeft: 8 }}>locked — every ball is physically identical (ADR-004 = the fairness guarantee).</span>
          </div>
        </div>
      </div>

      {/* layer editor */}
      <h2>Layers <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>· rendered bottom-to-top · exactly one “base” required</span></h2>
      <div className="panel">
        {LAYER_TYPES.map((t) => (
          <datalist id={`al-${t}`} key={t}>{ASSET_PRESETS[t].map((a) => <option key={a} value={a} />)}</datalist>
        ))}
        {def.layers.map((l, i) => (
          <div key={i}>
            <div className="layerrow">
              <select value={l.type} onChange={(e) => changeType(i, e.target.value as BallLayer["type"])}>
                {LAYER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              {l.type === "text"
                ? <input type="text" value={l.text ?? ""} placeholder="your text…" onChange={(e) => setLayer(i, { text: e.target.value })} />
                : <input type="text" list={`al-${l.type}`} value={l.assetId ?? l.shape ?? ""} placeholder={l.type === "pattern" ? "pick a pattern ▾" : l.type === "sparkle" ? "pick a sparkle ▾" : "assetId / shape"}
                    onChange={(e) => setLayer(i, l.type === "base" ? { shape: e.target.value } : { assetId: e.target.value })} />}
              <input type="color" value={tints(l)} onChange={(e) => setLayer(i, { tint: e.target.value })} />
              <input type="number" step={0.1} min={0} max={1} value={l.opacity ?? 1} title="opacity"
                onChange={(e) => setLayer(i, { opacity: Number(e.target.value) })} />
              <div className="inline">
                <button className="ghost sm" onClick={() => moveLayer(i, -1)} disabled={i === 0} title="up">↑</button>
                <button className="ghost sm" onClick={() => moveLayer(i, 1)} disabled={i === def.layers.length - 1} title="down">↓</button>
                <button className="ghost sm" onClick={() => removeLayer(i)} title="remove">✕</button>
              </div>
            </div>
            {PLACEABLE.has(l.type) && (
              <div className="layerpos">
                <label>X<input type="range" min={-1} max={1} step={0.05} value={l.offsetX ?? 0} onChange={(e) => setLayer(i, { offsetX: Number(e.target.value) })} /></label>
                <label>Y<input type="range" min={-1} max={1} step={0.05} value={l.offsetY ?? 0} onChange={(e) => setLayer(i, { offsetY: Number(e.target.value) })} /></label>
                {SIZABLE.has(l.type) && <label>size<input type="range" min={0.15} max={1.6} step={0.05} value={l.size ?? (l.type === "text" ? 0.55 : 1)} onChange={(e) => setLayer(i, { size: Number(e.target.value) })} /></label>}
                {(l.offsetX || l.offsetY) ? <button className="ghost sm" title="center" onClick={() => setLayer(i, { offsetX: 0, offsetY: 0 })}>⌖</button> : null}
              </div>
            )}
          </div>
        ))}
        <div className="inline" style={{ marginTop: 8, flexWrap: "wrap", gap: 6 }}>
          <span className="muted" style={{ fontSize: 12 }}>Add layer:</span>
          {LAYER_TYPES.map((t) => (
            <button key={t} className="ghost sm" disabled={t === "base" && hasBase} onClick={() => addLayer(t)}>+ {t}</button>
          ))}
        </div>
      </div>

      {/* trail */}
      <h2>Trail</h2>
      <div className="panel">
        <label className="inline" style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={!!def.trail} style={{ width: "auto" }}
            onChange={(e) => update({ trail: e.target.checked ? { particleAssetId: "spark_default", tint: "#ffffff", density: 1 } : undefined })} /> enabled
        </label>
        {def.trail && (
          <div className="row">
            <div className="field grow"><label>Particle asset</label>
              <input type="text" value={def.trail.particleAssetId} onChange={(e) => update({ trail: { ...def.trail!, particleAssetId: e.target.value } })} /></div>
            <div className="field"><label>Tint</label>
              <input type="color" value={def.trail.tint} onChange={(e) => update({ trail: { ...def.trail!, tint: e.target.value } })} /></div>
            <div className="field"><label>Density</label>
              <input type="number" step={0.1} min={0} max={3} value={def.trail.density} onChange={(e) => update({ trail: { ...def.trail!, density: Number(e.target.value) } })} /></div>
          </div>
        )}
      </div>

      {/* actions */}
      <div className="inline" style={{ marginTop: 18, gap: 10, flexWrap: "wrap" }}>
        <button onClick={validate} disabled={busy}>{busy ? "…" : "Validate (core)"}</button>
        <button onClick={save} disabled={busy}>Save draft</button>
        {/* lifecycle (msgs 2549/2551): publish makes a ball raceable; disable retires it. */}
        {authored && def.status === "draft" && <button onClick={() => transition("publish", "Published")} disabled={busy} title="make this ball eligible to race">▲ Publish</button>}
        {authored && def.status === "published" && <>
          <button className="ghost" onClick={() => transition("unpublish", "Unpublished")} disabled={busy} title="back to draft (editable, not raceable)">Unpublish</button>
          <button className="danger sm" onClick={() => transition("disable", "Disabled")} disabled={busy} title="retire — stops participating in races">⊘ Disable</button>
        </>}
        {authored && def.status === "archived" && <button onClick={() => transition("publish", "Re-enabled")} disabled={busy} title="re-enable for races">▲ Enable</button>}
        <button className="ghost" onClick={exportJson}>Export JSON</button>
        <button className="danger sm" onClick={del} disabled={busy}>Delete draft</button>
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
        validation runs the same <span className="pill">@marbles-race/core</span> as CI · save persists to Postgres ·
        publish → assign on the <a href="#/pools">Pools</a> page to race it (physics identical for every ball, ADR-004).
      </p>

      {saved && <div className="panel" style={{ marginTop: 14, borderColor: "#2c5a3f" }}><span className="good">✓ {saved}.</span></div>}
      {val && <ValReport msg={val} />}
    </div>
  );
}

function ValReport({ msg }: { msg: ValMsg }) {
  if (msg.error) return <div className="err" style={{ marginTop: 14 }}>{msg.error}</div>;
  const r = msg.result;
  if (!r) return null;
  return (
    <div style={{ marginTop: 16 }}>
      <h2>Validation <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>· {msg.ms?.toFixed(1)} ms · core validateBallDef</span></h2>
      <div className="panel">
        {r.ok
          ? <div className="good">✓ PASS — physics locked (ADR-004), exactly one base layer, license + tags valid.</div>
          : (
            <>
              <div className="bad" style={{ marginBottom: 8 }}>✗ {r.errors.length} issue{r.errors.length === 1 ? "" : "s"}</div>
              <ul className="checklist">
                {r.errors.map((e, i) => <li key={i}><span className="bad">✗</span> <span className="mono">{e.path}</span> — {e.message}</li>)}
              </ul>
            </>
          )}
      </div>
    </div>
  );
}
