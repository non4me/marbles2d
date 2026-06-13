// A hand-authored demo course (the procedural generator is M4). It exercises
// every collider kind — segment shelves + a circle bumper, a curved arc lip, and
// a swinging pendulum — so M2/M3 prove the whole engine, not just a straight drop.
// +Y is down. This is a FIXTURE (test/demo data), not production content; it
// lives in core only so tests, the CLI and the player can import identical
// geometry.
//
// Geometry principle: ALTERNATING CHEVRONS. A `^` peak splits the falling stream
// left/right; an offset `V` valley merges it back through a centre gap; repeat.
// The properties this buys, and why each matters for a fair-betting demo:
//   • FLOW — every shelf is downhill and every valley drains through an OPEN centre
//     gap (no closed pocket, no circle apex for a straight-falling ball to stall on
//     under the speed floor), so all balls always reach the bottom.
//   • MIXING — the split→merge cycle plus a scramble row up top decorrelate finish
//     position from the spawn slot, so no centre/edge ball is doomed.
//   • BALANCE — the field is left-right symmetric, and the long diagonal "edge
//     rides" (the one structural fast lane) are damped with shelf friction + gutter
//     kickers so no single ball runs away with it. (Real per-course EV-balancing
//     with the bias probe is M4/M8; this just keeps the demo visibly unrigged.)

import type { CourseDesc, Collider } from "../schemas/types.js";

const CENTER = 400;
const LEFT_X = 135; // chevron outer reach. Sits off the wall (80) so balls turn
const RIGHT_X = 665; // the corner cleanly instead of wedging against it.
const DROP = 150; // vertical fall per chevron shelf
const GAP = 34; // half-width of the open centre gap a valley drops through
const ROWS = 9; // chevron rows — enough split→merge cycles to wash out the spawn slot
const ROW_PITCH = DROP + 45; // vertical distance between rows (a little clear air between)
const SHELF_FRICTION = 0.05; // light — geometry does the flow work

const shelf = (ax: number, ay: number, bx: number, by: number): Collider => ({
  kind: "segment", a: { x: ax, y: ay }, b: { x: bx, y: by }, restitution: 0.4, friction: SHELF_FRICTION,
});
const wall = (ax: number, ay: number, bx: number, by: number): Collider => ({
  kind: "segment", a: { x: ax, y: ay }, b: { x: bx, y: by }, restitution: 0.4, friction: 0.06,
});
const bumper = (x: number, y: number, radius: number): Collider => ({
  kind: "circle", center: { x, y }, radius, restitution: 0.55, friction: 0.02,
});

/** `^` — apex at centre, two shelves sloping down to the outer reach. Splits the stream. */
const peak = (yTop: number): Collider[] => [
  shelf(CENTER, yTop, LEFT_X, yTop + DROP),
  shelf(CENTER, yTop, RIGHT_X, yTop + DROP),
];
/** `V` — two shelves sloping inward to an open centre gap (+ a scatter bumper below it). Merges the stream. */
const valley = (yTop: number): Collider[] => [
  shelf(LEFT_X, yTop, CENTER - GAP, yTop + DROP),
  shelf(RIGHT_X, yTop, CENTER + GAP, yTop + DROP),
  bumper(CENTER, yTop + DROP + 40, 24),
];
function chevronCascade(): Collider[] {
  const out: Collider[] = [];
  // Scramble tents right under the spawns: short diagonal `^` segments that split
  // the falling cluster sideways BEFORE the first chevron, so finish position
  // decorrelates from spawn slot. This rescues the centre balls (3,4), which
  // otherwise land on the first peak's apex and are doomed to the longest path.
  // Segments (not circles) so balls always roll off downhill. Mirror-symmetric.
  out.push(
    shelf(CENTER, 150, CENTER - 95, 215), shelf(CENTER, 150, CENTER + 95, 215), // centre tent
    shelf(215, 175, 150, 235), shelf(585, 175, 650, 235), // outer fins, kick edges inward
  );
  // Alternating peak / valley rows down the course. Peaks split, valleys merge.
  let y = 290;
  for (let row = 0; row < ROWS; row++) {
    out.push(...(row % 2 === 0 ? peak(y) : valley(y)));
    y += ROW_PITCH;
  }
  return out;
}

export function buildDemoCourse(): CourseDesc {
  return {
    id: "demo_chevron",
    version: 1,
    bounds: { width: 800, height: 2440 },
    gravity: { x: 0, y: 980 },
    ballRadius: 14,
    spawns: Array.from({ length: 8 }, (_, i) => ({ x: 150 + i * 70, y: 60 })),
    spawn: { xJitter: 18, vxJitter: 46, vy0: 70 },
    finishY: 2360,
    // Pacing on (demo): cap terminal speed and keep a gentle downward floor so a
    // marble never quite stalls on a shallow shelf. The geometry does the real
    // flow work, so the floor is light (a heavy floor fights near-vertical contacts).
    pacing: { maxSpeed: 1400, minDownSpeed: 55 },
    colliders: [
      // outer walls
      wall(80, 0, 80, 2440),
      wall(720, 0, 720, 2440),
      // alternating-chevron mixing cascade
      ...chevronCascade(),
      // a curved arc lip near the bottom for one last deflection before the finish
      { kind: "arc", center: { x: 400, y: 2240 }, radius: 150, startAngle: 0.18 * Math.PI, endAngle: 0.82 * Math.PI, restitution: 0.45, friction: 0.03 },
    ],
    obstacles: [
      // Sits BELOW the lattice, above the finish, where every ball funnels past it
      // — so the moving obstacle is always exercised (and adds a final deflection),
      // rather than being shielded mid-cascade and never touched.
      {
        id: "pendulum_gate",
        kind: "pendulum",
        stateFn: "pendulum_sine_v1",
        pivot: { x: 400, y: 1860 },
        armLength: 235,
        bobRadius: 46,
        restitution: 0.55,
        params: { periodMs: 2200, phase: 0, amplitudeRad: 1.1 },
      },
    ],
  };
}

/** Default 8-ball lineup for the demo (classic colours; cosmetic only). */
export const DEMO_BALLS = [
  { id: 0, ballDef: "ball_red" },
  { id: 1, ballDef: "ball_blue" },
  { id: 2, ballDef: "ball_green" },
  { id: 3, ballDef: "ball_yellow" },
  { id: 4, ballDef: "ball_purple" },
  { id: 5, ballDef: "ball_orange" },
  { id: 6, ballDef: "ball_cyan" },
  { id: 7, ballDef: "ball_pink" },
];
