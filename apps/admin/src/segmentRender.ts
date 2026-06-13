// Canvas-2D preview of a segment's geometry (colliders, obstacles, ports), fitted
// to the canvas. The designer sees the shape they authored. (The live race replay
// uses the shared PixiJS player; this lightweight static preview is for the editor.)

import type { TrackSegment } from "@marbles-race/core";

type Port = TrackSegment["ports"]["in"][number];

export function drawSegment(canvas: HTMLCanvasElement, seg: TrackSegment): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const bw = seg.bounds.width;
  const bh = seg.bounds.height;
  const pad = 14;
  const scale = Math.min((W - 2 * pad) / bw, (H - 2 * pad) / bh);
  const ox = (W - bw * scale) / 2;
  const oy = pad;
  const tx = (x: number): number => ox + x * scale;
  const ty = (y: number): number => oy + y * scale;

  ctx.strokeStyle = "#2a323d";
  ctx.lineWidth = 1;
  ctx.strokeRect(tx(0), ty(0), bw * scale, bh * scale);

  for (const c of seg.geometry.staticColliders) {
    ctx.lineWidth = 2;
    if (c.kind === "segment") {
      ctx.strokeStyle = "#9aa6b5";
      ctx.beginPath();
      ctx.moveTo(tx(c.a.x), ty(c.a.y));
      ctx.lineTo(tx(c.b.x), ty(c.b.y));
      ctx.stroke();
    } else if (c.kind === "circle") {
      ctx.strokeStyle = "#ff9f40";
      ctx.beginPath();
      ctx.arc(tx(c.center.x), ty(c.center.y), c.radius * scale, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.strokeStyle = "#b388ff";
      ctx.beginPath();
      ctx.arc(tx(c.center.x), ty(c.center.y), c.radius * scale, c.startAngle, c.endAngle);
      ctx.stroke();
    }
  }

  for (const o of seg.obstacles) {
    ctx.fillStyle = "#57e08a";
    ctx.beginPath();
    ctx.arc(tx(o.position.x), ty(o.position.y), 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(o.ref, tx(o.position.x) + 7, ty(o.position.y) - 6);
  }

  const drawPort = (p: Port, color: string): void => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tx(p.position.x - p.width / 2), ty(p.position.y));
    ctx.lineTo(tx(p.position.x + p.width / 2), ty(p.position.y));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(tx(p.position.x), ty(p.position.y), 3, 0, Math.PI * 2);
    ctx.fill();
  };
  for (const p of seg.ports.in) drawPort(p, "#5a9bff"); // in = blue
  for (const p of seg.ports.out) drawPort(p, "#ffd23f"); // out = amber
}
