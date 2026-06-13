// Standalone provably-fair REPLAY player.
//
// It does NOT simulate. It loads a replay bundle (course geometry + a Recording),
// draws the geometry ONCE (R15: build static geometry on a cached layer, never
// per-frame), then animates the balls by interpolating the Recording's 30 Hz
// snapshot frames against a playhead clock (R14: the playhead is the single time
// source — in a live host it is driven by the server clock, here by wall time).
//
// Import discipline: the only @marbles-race/core import is the physics-free
// "/replay" entry (commitment check). Everything physical arrives as bundle DATA,
// so the player bundle can never pull in the simulator/track-gen (enforced by
// dependency-cruiser + the no-physics-symbols build gate).

import { Application, Container, Graphics, Sprite, Texture } from "pixi.js";
import { fromHex, verifyCommit } from "@marbles-race/core/replay";
import { ProtocolBridge, windowTransport } from "@marbles-race/protocol";
import { renderDesignCanvas, renderNumberCanvas, type Layer } from "./ballRender.js";

// ---- bundle shape (structural; declared locally to avoid importing core types) ----
interface V2 { x: number; y: number }
type Collider =
  | { kind: "segment"; a: V2; b: V2 }
  | { kind: "arc"; center: V2; radius: number; startAngle: number; endAngle: number }
  | { kind: "circle"; center: V2; radius: number };
interface Pendulum {
  kind: "pendulum"; stateFn?: string; pivot: V2; armLength: number; bobRadius: number;
  params: { periodMs: number; phase: number; amplitudeRad: number };
}
interface Course {
  bounds: { width: number; height: number };
  ballRadius: number; finishY: number;
  colliders: Collider[]; obstacles: Pendulum[];
}
interface FrameBall { id: number; x: number; y: number; spin: number }
interface Frame { t: number; balls: FrameBall[] }
interface Bundle {
  course: Course;
  /** display colour per ball-def, from the backend (real authored marble colours). */
  ballColors?: Record<string, string>;
  /** full authored layer stack (+ trail) per ball-def — lets the player draw the REAL design. */
  ballDesigns?: Record<string, { name: string; layers: Layer[]; trail?: { tint?: string; density?: number } }>;
  recording: {
    roundId?: string;
    provablyFair: { commitment: string; serverSeed: string | null; clientSeed: string; nonce: number };
    balls: { id: number; ballDef: string }[];
    frames: Frame[];
    events: { t: number; type: string; ballId?: number; place?: number }[];
    result: { order: number[]; finishTimesMs: number[] };
  };
  derived: { winner: number; durationMs: number; recordingHash: string };
}

const BALL_COLORS: Record<string, number> = {
  ball_red: 0xff5a5a, ball_blue: 0x5a9bff, ball_green: 0x57e08a, ball_yellow: 0xffd23f,
  ball_purple: 0xb388ff, ball_orange: 0xff9f40, ball_cyan: 0x3df0ff, ball_pink: 0xff7eb6,
};
const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
};

async function main(): Promise<void> {
  // ?roundId=<id> → fetch that round's replay bundle from the backend (same origin).
  // ?pub=1 picks the PUBLIC /v1 bundle endpoint (no auth — used by the investor demo
  // page); otherwise the admin endpoint (behind the auth the page already passed).
  // No roundId → the bundled standalone demo.
  const params = new URLSearchParams(location.search);
  const roundId = params.get("roundId");
  const pub = params.get("pub") === "1";
  const src = roundId
    ? (pub ? `/v1/rounds/${encodeURIComponent(roundId)}/bundle` : `/admin/rounds/${encodeURIComponent(roundId)}/bundle`)
    : "./demo-bundle.json";
  const res = await fetch(src);
  if (!res.ok) throw new Error(`failed to load replay (${src}): HTTP ${res.status}`);
  const bundle = (await res.json()) as Bundle;
  const { course, recording, derived } = bundle;
  if (roundId) document.title = `marbles2d · ${roundId}`;

  // Prefer the backend's real per-ball colours; fall back to the legacy id map.
  const colorFor = (def: string): number => {
    const hex = bundle.ballColors?.[def];
    return hex ? parseInt(hex.replace("#", ""), 16) : (BALL_COLORS[def] ?? 0xcccccc);
  };
  const hexFor = (def: string): string => bundle.ballColors?.[def] ?? "#cccccc";
  const pf = recording.provablyFair;

  // ---- provably-fair surface the player CAN check on its own: the revealed
  // server seed must hash to the pre-published commitment (full re-simulation is
  // the separate verifier). ----
  const fairOk = pf.serverSeed !== null && verifyCommit(fromHex(pf.serverSeed), pf.commitment);
  $("hud-seed").textContent = `${pf.clientSeed} #${pf.nonce}`;
  $("hud-commit").textContent = pf.commitment.replace("sha256:", "").slice(0, 16) + "…";
  $("hud-hash").textContent = derived.recordingHash.replace("sha256:", "").slice(0, 16) + "…";
  const fairEl = $("hud-fair");
  fairEl.textContent = fairOk ? "commitment ✓ verified" : "unverified";
  fairEl.classList.add(fairOk ? "ok" : "bad");

  // ---- info-block collapse toggle (msg 2588): a caret in the header hides the body,
  // leaving just the title bar. Persisted in localStorage so it sticks across the demo's
  // per-race iframe swaps (same-origin). ----
  const hud = $("hud");
  const hudToggle = $("hud-toggle");
  const COLLAPSE_KEY = "m2d.hud.collapsed";
  const setCollapsed = (collapsed: boolean): void => {
    hud.classList.toggle("collapsed", collapsed);
    hudToggle.setAttribute("aria-expanded", String(!collapsed));
    hudToggle.textContent = collapsed ? "▸" : "▾";
    try { localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0"); } catch { /* storage may be blocked in an embed */ }
  };
  let collapsed0 = false;
  try { collapsed0 = localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { /* ignore */ }
  setCollapsed(collapsed0);
  hudToggle.addEventListener("click", () => setCollapsed(!hud.classList.contains("collapsed")));

  // ---- Pixi app ----
  const app = new Application();
  await app.init({
    background: 0x0a0c12, antialias: true, resizeTo: window,
    resolution: Math.min(window.devicePixelRatio || 1, 2), autoDensity: true,
  });
  $("stage").appendChild(app.canvas);

  const camera = new Container();
  app.stage.addChild(camera);
  const world = new Container();
  camera.addChild(world);

  // ---- static geometry, drawn ONCE ----
  const geo = new Graphics();
  // play area frame + finish band
  geo.rect(0, 0, course.bounds.width, course.bounds.height).stroke({ width: 3, color: 0x1c2336 });
  geo.rect(0, course.finishY, course.bounds.width, course.bounds.height - course.finishY)
    .fill({ color: 0x12351f, alpha: 0.5 });
  geo.moveTo(0, course.finishY).lineTo(course.bounds.width, course.finishY)
    .stroke({ width: 3, color: 0x57e08a, alpha: 0.9 });
  for (const c of course.colliders) {
    if (c.kind === "segment") {
      geo.moveTo(c.a.x, c.a.y).lineTo(c.b.x, c.b.y).stroke({ width: 6, color: 0x3a4566 });
    } else if (c.kind === "circle") {
      geo.circle(c.center.x, c.center.y, c.radius).fill({ color: 0x2b3550 }).stroke({ width: 2, color: 0x47557d });
    } else {
      // arc → polyline sample (rendering only; no determinism constraint here)
      const steps = 24;
      for (let i = 0; i <= steps; i++) {
        const a = c.startAngle + (c.endAngle - c.startAngle) * (i / steps);
        const x = c.center.x + Math.cos(a) * c.radius;
        const y = c.center.y + Math.sin(a) * c.radius;
        if (i === 0) geo.moveTo(x, y); else geo.lineTo(x, y);
      }
      geo.stroke({ width: 5, color: 0x47557d });
    }
  }
  world.addChild(geo);

  // ---- dynamic layers ----
  const penduLayer = new Graphics();
  world.addChild(penduLayer);
  const trailLayer = new Graphics();
  world.addChild(trailLayer);
  const ballContainer = new Container();
  world.addChild(ballContainer);

  // Per ball: a node holding the DESIGN sprite (spins with the ball's roll) and the NUMBER
  // sprite on top (stays upright, always readable) — msg 2541. Textures built ONCE (R15),
  // sized to the physics diameter. Falls back to a flat tinted disc with no design.
  const D = 2 * course.ballRadius;
  interface BallNode { node: Container; design: Sprite; trailColor: number; trailDensity: number }
  const ballNodes = new Map<number, BallNode>();
  for (const b of recording.balls) {
    const dd = bundle.ballDesigns?.[b.ballDef];
    const layers: Layer[] = dd?.layers ?? [{ type: "base", tint: hexFor(b.ballDef) }];
    const design = new Sprite(Texture.from(renderDesignCanvas(layers, 160)));
    design.anchor.set(0.5); design.width = design.height = D;
    const number = new Sprite(Texture.from(renderNumberCanvas(b.id + 1, 160)));
    number.anchor.set(0.5); number.width = number.height = D;
    const node = new Container();
    node.addChild(design, number);
    ballContainer.addChild(node);
    const trailColor = dd?.trail?.tint ? parseInt(dd.trail.tint.replace("#", ""), 16) : colorFor(b.ballDef);
    ballNodes.set(b.id, { node, design, trailColor, trailDensity: dd?.trail?.density ?? 0 });
  }

  // finish line-up: each finished ball slides into a single row just below the finish, in
  // finishing order (place 0 = leftmost), so the final order is obvious by number (msg 2526).
  const n = recording.balls.length;
  const placeOf = new Map<number, number>();
  recording.result.order.forEach((id, place) => placeOf.set(id, place));
  const finishMsOf = (id: number): number => recording.result.finishTimesMs[placeOf.get(id) ?? 0] ?? Infinity;
  const podY = course.finishY + Math.min(70, (course.bounds.height - course.finishY) * 0.55);
  const podLeft = course.bounds.width * 0.12, podRight = course.bounds.width * 0.88;
  const podX = (place: number): number => (n <= 1 ? course.bounds.width / 2 : podLeft + (podRight - podLeft) * (place / (n - 1)));

  // ---- frame interpolation ----
  const frames = recording.frames;
  const lastT = frames[frames.length - 1]!.t;
  const ballDefById = new Map<number, string>(recording.balls.map((b) => [b.id, b.ballDef]));

  const sampleBall = (id: number, tMs: number): { x: number; y: number; spin: number } => {
    // locate bracketing frames (linear scan from a hint is fine at 30 Hz)
    let hi = 1;
    while (hi < frames.length && frames[hi]!.t < tMs) hi++;
    const f1 = frames[Math.min(hi, frames.length - 1)]!;
    const f0 = frames[Math.max(hi - 1, 0)]!;
    const span = f1.t - f0.t || 1;
    const u = Math.max(0, Math.min(1, (tMs - f0.t) / span));
    const b0 = f0.balls[id]!, b1 = f1.balls[id]!;
    return { x: b0.x + (b1.x - b0.x) * u, y: b0.y + (b1.y - b0.y) * u, spin: b0.spin + (b1.spin - b0.spin) * u };
  };

  // Bob position, mirroring core/obstacles/registry: a pendulum SWINGS (bounded sine), a
  // rotor SPINS (unbounded linear angle). Same pivot+arm placement → the player draws the
  // obstacle exactly where the sim collided it.
  const bobFor = (ob: Pendulum, tMs: number): V2 => {
    const omega = (2 * Math.PI) / ob.params.periodMs;
    const theta = ob.stateFn === "rotor_linear_v1"
      ? omega * tMs + ob.params.phase
      : ob.params.amplitudeRad * Math.sin(omega * tMs + ob.params.phase);
    return { x: ob.pivot.x + ob.armLength * Math.sin(theta), y: ob.pivot.y + ob.armLength * Math.cos(theta) };
  };

  // ---- HUD leaderboard: the PRE-GENERATED finishing order, shown from t=0 ----
  // The whole point of a replay is that the backend computed the result up-front and the
  // player only plays it back. So we list every ball in its PREDICTED finishing order
  // immediately (msg 2583) — each row carrying the ball's REAL design (a mini render of its
  // actual layer stack, not a flat colour disc). As the playhead reaches each ball's finish,
  // its time column fills in and a ✓ next to the number confirms it landed exactly where the
  // backend predicted — making "result generated ahead of time, replayed on the front end"
  // visible. Rows are built ONCE (R15); the per-frame update only flips time/✓/state.
  const board = $("board");
  const order = recording.result.order;
  const finishTimes = recording.result.finishTimesMs;
  const swatchUrl = (id: number): string => {
    const def = ballDefById.get(id) ?? "";
    const dd = bundle.ballDesigns?.[def];
    const layers: Layer[] = dd?.layers ?? [{ type: "base", tint: hexFor(def) }];
    return renderDesignCanvas(layers, 48).toDataURL();
  };
  interface BoardRow { slot: HTMLElement; t: HTMLElement; chk: HTMLElement; ftMs: number }
  const boardRows: BoardRow[] = order.map((id, place) => {
    const slot = document.createElement("div");
    slot.className = "slot pending";
    // race NUMBER the marble wears (id+1, 1-8) so the list matches the ball (msg 2553).
    slot.innerHTML = `<span class="pos">${place + 1}.</span>` +
      `<img class="swatch" src="${swatchUrl(id)}" alt="" />` +
      `<span class="nm">#${id + 1}</span><span class="chk"></span><span class="t">—</span>`;
    board.appendChild(slot);
    return { slot, t: slot.querySelector(".t") as HTMLElement, chk: slot.querySelector(".chk") as HTMLElement,
      ftMs: finishTimes[place] ?? Infinity };
  });
  const renderBoard = (tMs: number): void => {
    for (const r of boardRows) {
      const done = r.ftMs <= tMs;
      r.slot.classList.toggle("done", done);
      r.slot.classList.toggle("pending", !done);
      r.chk.textContent = done ? "✓" : "";
      r.t.textContent = done ? (r.ftMs / 1000).toFixed(2) + "s" : "—";
    }
  };

  // ---- playhead & clock (R14: server-authoritative when embedded) ----
  // Three clock sources, in priority order:
  //   1. ?t=MS        — freeze at a fixed time (deterministic thumbnail / proof shot).
  //   2. serverStartedAt — anchor playMs = now - raceStart, so a mid-race joiner is
  //      in sync (R14). Set from ?startedAt=<unixms> or a host RACE_STARTED message.
  //   3. otherwise    — local wall-clock advance + loop (standalone demo).
  const frozenAt = params.get("t");
  const frozenMs = frozenAt === null ? null : Number(frozenAt);
  const startedAtParam = params.get("startedAt");
  let serverStartedAt: number | null = startedAtParam === null ? null : Number(startedAtParam);
  const END_HOLD = 1800; // pause on the final frame before looping (standalone only)
  let playMs = frozenMs ?? 0;
  let cameraY = 0;
  let cameraInit = false; // first frame SNAPS to target (so a frozen ?t= proof-shot frames the leader immediately, instead of needing ~50 rAF ticks to converge — headless captures too few)

  // ---- host bridge (only when embedded in an iframe) ----
  const embedded = window.parent !== window;
  let bridge: ProtocolBridge | null = null;
  let finishedSent = false;
  if (embedded) {
    bridge = new ProtocolBridge(windowTransport(window.parent, window));
    bridge.send({ protocolVersion: "1.0", type: "READY", playerVersion: "0.1.0",
      capabilities: { maxFps: 60, webgl: 2, webgpu: false } });
    bridge.on("RACE_STARTED", (m) => { serverStartedAt = m.startedAt; });
    bridge.on("DESTROY", () => { bridge?.dispose(); app.destroy(true); });
  }

  app.ticker.add((ticker) => {
    if (frozenMs !== null) {
      playMs = frozenMs;
    } else if (serverStartedAt !== null) {
      playMs = Math.max(0, Date.now() - serverStartedAt); // server-anchored (R14)
    } else {
      playMs += ticker.deltaMS;
      // host-driven (embedded demo): HOLD on the finish line-up — the host owns the
      // lifecycle and swaps in the next round; never self-loop (that looked like the race
      // "resetting to a different one" mid-pause). Standalone /play loops after a beat.
      if (embedded) { if (playMs > lastT) playMs = lastT; }
      else if (playMs > lastT + END_HOLD) playMs = 0;
    }
    const tMs = Math.min(playMs, lastT);

    // tell the host the authoritative result once the replay completes.
    if (bridge && !finishedSent && playMs >= lastT) {
      finishedSent = true;
      bridge.send({ protocolVersion: "1.0", type: "RACE_FINISHED", roundId: recording.roundId ?? "",
        finishedAt: Date.now(), result: recording.result,
        provablyFair: { seedReveal: pf.serverSeed ?? "", fullSeed: "" } });
    }

    // balls — racing balls sit at their exact physics position and SPIN (design rotates by
    // the rolled angle, number stays upright); finished balls slide into the podium row in
    // finishing order. A fading colour trail follows each racing ball (msg 2541).
    trailLayer.clear();
    let leadY = 0;
    for (const b of recording.balls) {
      const bn = ballNodes.get(b.id)!;
      if (tMs >= finishMsOf(b.id)) {
        const tx = podX(placeOf.get(b.id) ?? 0);
        bn.node.position.set(bn.node.position.x + (tx - bn.node.position.x) * 0.12, bn.node.position.y + (podY - bn.node.position.y) * 0.12);
      } else {
        const p = sampleBall(b.id, tMs);
        bn.node.position.set(p.x, p.y);
        bn.design.rotation = p.spin; // roll — the design spins; the number child stays upright
        if (p.y > leadY) leadY = p.y;
        if (bn.trailDensity > 0) {
          const steps = 6;
          for (let s = steps; s >= 1; s--) {
            const past = sampleBall(b.id, tMs - s * 26);
            const a = (1 - s / (steps + 1)) * 0.45 * Math.min(1, bn.trailDensity);
            trailLayer.circle(past.x, past.y, course.ballRadius * (1 - s / (steps + 2))).fill({ color: bn.trailColor, alpha: a });
          }
        }
      }
    }
    if (leadY === 0) leadY = podY; // all finished → keep the podium framed

    // dynamic obstacles: pendulums swing (purple), rotor spinners spin (orange).
    penduLayer.clear();
    for (const ob of course.obstacles) {
      const bob = bobFor(ob, tMs);
      const rotor = ob.stateFn === "rotor_linear_v1";
      const arm = rotor ? 0xffa033 : 0x47557d;
      penduLayer.moveTo(ob.pivot.x, ob.pivot.y).lineTo(bob.x, bob.y).stroke({ width: rotor ? 5 : 3, color: arm });
      penduLayer.circle(ob.pivot.x, ob.pivot.y, 5).fill({ color: arm });
      penduLayer.circle(bob.x, bob.y, ob.bobRadius).fill({ color: rotor ? 0xff7a18 : 0x8a6cff }).stroke({ width: 2, color: 0xffffff, alpha: 0.5 });
    }

    // camera: fit the corridor to ~78% of the viewport, follow the leader vertically.
    // app.screen is the CSS-logical viewport (renderer.width is already resolution-scaled —
    // dividing it by resolution again under-sizes the view to half and shoves it left).
    const vw = app.screen.width;
    const vh = app.screen.height;
    const scale = (vw * 0.78) / course.bounds.width;
    const halfView = vh / 2 / scale;
    const targetY = Math.max(halfView, Math.min(course.bounds.height - halfView, leadY - 60));
    cameraY = cameraInit ? cameraY + (targetY - cameraY) * 0.08 : targetY; // snap on first frame, smooth-follow after
    cameraInit = true;
    camera.scale.set(scale);
    camera.position.set(vw / 2 - (course.bounds.width / 2) * scale, vh / 2 - cameraY * scale);

    $("hud-t").textContent = (tMs / 1000).toFixed(2) + "s";
    renderBoard(tMs);
  });
}

main().catch((e: unknown) => {
  const pre = document.createElement("pre");
  pre.style.cssText = "position:fixed;inset:20px;color:#ff5252;white-space:pre-wrap;z-index:99";
  pre.textContent = String((e as Error)?.stack ?? e); // textContent, not HTML — no injection
  document.body.appendChild(pre);
});
