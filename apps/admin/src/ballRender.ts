// Canvas-2D preview of a BallDef's layered visual model — the WYSIWYG the player
// renders is a plain tinted circle, so this is the only place the rich `layers`
// (base / pattern / stripe / icon / shine / sparkle) + trail are actually
// interpreted. assetId keywords drive placement; the editor calls this on every
// edit so the designer sees the marble they're authoring.

import type { BallDef, BallLayer } from "@marbles-race/core";

const clamp = (n: number, lo = 0, hi = 255): number => Math.max(lo, Math.min(hi, n));
const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  const v = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0").slice(0, 6);
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
};
const shade = (hex: string, amt: number): string => {
  const [r, g, b] = hexToRgb(hex || "#888888");
  const f = (c: number): number => clamp(Math.round(c + amt));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
};
const rgba = (hex: string, a: number): string => {
  const [r, g, b] = hexToRgb(hex || "#ffffff");
  return `rgba(${r},${g},${b},${a})`;
};

/** Fill a 5-point star centered at (x,y) with outer radius r (uses current fillStyle). */
function fillStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const inner = r * 0.42;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? r : inner;
    const px = x + Math.cos(ang) * rad;
    const py = y + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

interface DrawOpts { trail?: boolean }

/** Layer position offset, as a fraction of the radius (msg 2552). */
const offX = (l: BallLayer, R: number): number => (l.offsetX ?? 0) * R;
const offY = (l: BallLayer, R: number): number => (l.offsetY ?? 0) * R;

export function drawBall(canvas: HTMLCanvasElement, def: BallDef, opts: DrawOpts = {}): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const cx = W / 2;
  const cy = H / 2;
  const R = Math.min(W, H) * 0.34;

  // ground shadow for depth
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.ellipse(cx, cy + R * 1.15, R * 0.8, R * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const layers = def.layers ?? [];
  const baseTint = layers.find((l) => l.type === "base")?.tint ?? "#cccccc";

  // ---- behind the body: the trail ----
  if (opts.trail && def.trail) drawTrail(ctx, cx, cy, R, def.trail.tint, def.trail.density);

  // ---- the body: clipped to the sphere, layers in author order ----
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  for (const l of layers) {
    if (l.type === "base") drawSphere(ctx, cx, cy, R, l.tint ?? "#ffffff");
    else if (l.type === "pattern") drawPattern(ctx, cx, cy, R, l);
    else if (l.type === "stripe") drawStripe(ctx, cx, cy, R, l);
    else if (l.type === "icon") drawIcon(ctx, cx, cy, R, l);
    else if (l.type === "text") drawText(ctx, cx, cy, R, l);
  }
  ctx.restore();

  // ---- on top: shine, sparkle ----
  for (const l of layers) {
    if (l.type === "shine") drawShine(ctx, cx, cy, R, l.opacity ?? 0.6);
    else if (l.type === "sparkle") drawSparkle(ctx, cx, cy, R, l);
  }

  // crisp rim
  ctx.strokeStyle = rgba(shade(baseTint, -60), 0.6);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
}

function drawSphere(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, tint: string): void {
  const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R);
  g.addColorStop(0, shade(tint, 55));
  g.addColorStop(1, shade(tint, -35));
  ctx.fillStyle = g;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
}

// The pattern vocabulary the editor's assetId presets advertise. Each draws over
// whatever the layers below produced (clipped to the sphere). Keep this in sync
// with ASSET_PRESETS.pattern in pages/Balls.tsx.
function drawPattern(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, l: BallLayer): void {
  const tint = l.tint ?? "#888888";
  const id = (l.assetId ?? "solid_fill").toLowerCase();
  ctx.save();
  ctx.globalAlpha = l.opacity ?? 1;
  ctx.fillStyle = tint;
  if (id.includes("dot") || id.includes("polka")) {
    const step = R * 0.5;
    for (let y = cy - R; y < cy + R; y += step) for (let x = cx - R; x < cx + R; x += step) {
      ctx.beginPath(); ctx.arc(x + step / 2, y + step / 2, R * 0.1, 0, Math.PI * 2); ctx.fill();
    }
  } else if (id.includes("star")) {
    // same tiled grid as dots, but 5-point stars
    const step = R * 0.5;
    for (let y = cy - R; y < cy + R; y += step) for (let x = cx - R; x < cx + R; x += step) {
      fillStar(ctx, x + step / 2, y + step / 2, R * 0.13);
    }
  } else if (id.includes("checker")) {
    const n = 4; const s = (R * 2) / n;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if ((r + c) % 2 === 0) ctx.fillRect(cx - R + c * s, cy - R + r * s, s, s);
  } else if (id.includes("ring") || id.includes("concentric")) {
    ctx.lineWidth = R * 0.14; ctx.strokeStyle = tint;
    for (let rr = R * 0.85; rr > R * 0.1; rr -= R * 0.28) { ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke(); }
  } else if (id.includes("swirl") || id.includes("spiral")) {
    ctx.lineWidth = R * 0.16; ctx.strokeStyle = tint; ctx.beginPath();
    for (let a = 0; a < Math.PI * 5; a += 0.15) {
      const rr = (a / (Math.PI * 5)) * R; const x = cx + Math.cos(a) * rr; const y = cy + Math.sin(a) * rr;
      if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else if (id.includes("gradient")) {
    const horizontal = id.includes("horizontal");
    const g = horizontal ? ctx.createLinearGradient(cx - R, cy, cx + R, cy) : ctx.createLinearGradient(cx, cy - R, cx, cy + R);
    g.addColorStop(0, shade(tint, 45)); g.addColorStop(1, shade(tint, -55));
    ctx.fillStyle = g; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  } else if (id.includes("half")) {
    if (id.includes("vertical") || id.includes("left") || id.includes("right")) {
      ctx.fillRect(id.includes("right") ? cx : cx - R, cy - R, R, R * 2);
    } else {
      ctx.fillRect(cx - R, id.includes("bottom") ? cy : cy - R, R * 2, R);
    }
  } else if (id.includes("diagonal")) {
    ctx.beginPath(); ctx.moveTo(cx - R, cy - R); ctx.lineTo(cx + R, cy - R); ctx.lineTo(cx - R, cy + R); ctx.closePath(); ctx.fill();
  } else {
    // solid_fill (default): tinted sphere body
    drawSphere(ctx, cx, cy, R, tint);
  }
  ctx.restore();
}

function drawStripe(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, l: BallLayer): void {
  const tint = l.tint ?? "#888888";
  const id = (l.assetId ?? "stripe_horizontal_middle").toLowerCase();
  ctx.save();
  ctx.fillStyle = tint;
  ctx.globalAlpha = l.opacity ?? 1;
  ctx.translate(offX(l, R), offY(l, R)); // position offset (msg 2552)
  const band = R * 0.62;
  if (id.includes("diagonal")) {
    ctx.translate(cx, cy);
    ctx.rotate(-Math.PI / 4);
    ctx.fillRect(-R * 1.6, -band / 2, R * 3.2, band);
  } else if (id.includes("vertical")) {
    const x = id.includes("left") ? cx - R : id.includes("right") ? cx + R - band : cx - band / 2;
    ctx.fillRect(x, cy - R, band, R * 2);
  } else {
    const y = id.includes("top") ? cy - R : id.includes("bottom") ? cy + R - band : cy - band / 2;
    ctx.fillRect(cx - R, y, R * 2, band);
  }
  ctx.restore();
}

function drawIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, l: BallLayer): void {
  const tint = l.tint ?? "#ffffff";
  const id = l.assetId ?? "";
  ctx.globalAlpha = l.opacity ?? 1;
  ctx.fillStyle = tint;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // a recognisable glyph: emoji/short assetId rendered directly, else its initial.
  const glyph = /\p{Emoji}/u.test(id) ? id : id ? id[0]!.toUpperCase() : "★";
  ctx.font = `bold ${Math.round(R * (l.size ?? 1.0))}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(glyph, cx + offX(l, R), cy + offY(l, R) + R * 0.04);
  ctx.globalAlpha = 1;
}

// A short custom string (msg 2552): initials, a word, a number. Position via offset,
// scale via size, colour via tint — drawn with a dark outline so it reads on any body.
function drawText(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, l: BallLayer): void {
  const str = (l.text ?? l.assetId ?? "").toString();
  if (!str) return;
  ctx.save();
  ctx.globalAlpha = l.opacity ?? 1;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const px = Math.round(R * (l.size ?? 0.55));
  ctx.font = `900 ${px}px ui-sans-serif, system-ui, sans-serif`;
  const x = cx + offX(l, R), y = cy + offY(l, R);
  ctx.lineWidth = Math.max(2, px * 0.16);
  ctx.strokeStyle = "rgba(0,0,0,0.78)";
  ctx.strokeText(str, x, y);
  ctx.fillStyle = l.tint ?? "#ffffff";
  ctx.fillText(str, x, y);
  ctx.restore();
}

function drawShine(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, opacity: number): void {
  const hx = cx - R * 0.34;
  const hy = cy - R * 0.36;
  const g = ctx.createRadialGradient(hx, hy, 1, hx, hy, R * 0.85);
  g.addColorStop(0, `rgba(255,255,255,${opacity})`);
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = g;
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  ctx.restore();
}

// Deterministic sparkle point-sets per assetId variant (msg 2552): [dx, dy, scale],
// dx/dy as fractions of R. Keep in sync with ASSET_PRESETS.sparkle in pages/Balls.tsx.
const SPARKLE_VARIANTS: Record<string, [number, number, number][]> = {
  sparkle_default: [[0.35, -0.45, 0.18], [0.6, -0.1, 0.12], [0.15, -0.62, 0.1]],
  sparkle_dense: [[0.35, -0.45, 0.15], [0.6, -0.1, 0.1], [0.15, -0.6, 0.09], [-0.3, -0.35, 0.12], [-0.55, 0.1, 0.09], [0.1, 0.35, 0.11], [0.45, 0.4, 0.08], [-0.15, 0.6, 0.09]],
  sparkle_corners: [[-0.5, -0.5, 0.14], [0.5, -0.5, 0.14], [-0.5, 0.5, 0.14], [0.5, 0.5, 0.14]],
  sparkle_ring: Array.from({ length: 8 }, (_, i): [number, number, number] => [Math.cos((i / 8) * Math.PI * 2) * 0.62, Math.sin((i / 8) * Math.PI * 2) * 0.62, 0.1]),
  sparkle_scatter: [[-0.4, -0.3, 0.13], [0.25, -0.5, 0.11], [0.5, 0.15, 0.12], [-0.15, 0.45, 0.1], [-0.55, 0.35, 0.08]],
  sparkle_burst: [[0, 0, 0.4]],
};

function drawSparkle(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, l: BallLayer): void {
  const pts = SPARKLE_VARIANTS[(l.assetId ?? "sparkle_default")] ?? SPARKLE_VARIANTS.sparkle_default!;
  const scale = l.size ?? 1;
  const ox = offX(l, R), oy = offY(l, R);
  ctx.save();
  ctx.globalAlpha = l.opacity ?? 1;
  ctx.fillStyle = l.tint ?? "#ffffff";
  for (const [dx, dy, s] of pts) {
    const x = cx + dx * R + ox;
    const y = cy + dy * R + oy;
    const r = s * R * scale;
    ctx.beginPath();
    ctx.moveTo(x, y - r); ctx.lineTo(x + r * 0.28, y - r * 0.28); ctx.lineTo(x + r, y);
    ctx.lineTo(x + r * 0.28, y + r * 0.28); ctx.lineTo(x, y + r); ctx.lineTo(x - r * 0.28, y + r * 0.28);
    ctx.lineTo(x - r, y); ctx.lineTo(x - r * 0.28, y - r * 0.28); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function drawTrail(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, tint: string, density: number): void {
  const n = Math.max(3, Math.round((density || 1) * 9));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const x = cx - R * (0.6 + t * 2.6);
    const r = R * (1 - t * 0.7);
    ctx.fillStyle = rgba(tint, 0.28 * (1 - t));
    ctx.beginPath();
    ctx.arc(x, cy + Math.sin(t * 3) * R * 0.12, r, 0, Math.PI * 2);
    ctx.fill();
  }
}
