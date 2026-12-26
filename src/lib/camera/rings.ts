import { GAP_MM, PATCH_MM, RING_MM, type CardFinder, type CardLayout } from '../calibration/card';
import { applyHomography, fromQuad, type Matrix3x3, type Quad } from './homography';
import type { Photo } from './marks';

const EDGE_SLACK_MM = 0.6;
const CONTRAST = 25;
const OUTSIDE_MM = 1.4;
const SEEK_MM = 3;
const SEEK_STEP_MM = 0.5;

const HALF = PATCH_MM / 2;
const ON_RING = HALF - RING_MM / 2;
const AROUND = HALF + GAP_MM / 2;
const IN_HOLE = HALF - RING_MM - 0.6;
const DIRECTIONS = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

interface Edge {
  // mm outward from where it should be
  off: number;
  width: number;
}

export interface MarkCheck {
  // left, right, top, bottom
  edges: (Edge | null)[];
  on: boolean;
  widths: number[];
  hollow: number;
}

interface Shift {
  dx: number;
  dy: number;
}

export function cardToPhoto(layout: CardLayout, marks: Quad): Matrix3x3 | null {
  const centres = layout.finders.map((f) => ({ x: f.cx, y: f.cy })) as Quad;
  try {
    return fromQuad(centres, marks);
  } catch {
    return null;
  }
}

function grayAt(photo: Photo, H: Matrix3x3, x: number, y: number): number {
  const p = applyHomography(H, x, y);
  const px = Math.round(p.x);
  const py = Math.round(p.y);
  if (!(px >= 0 && py >= 0 && px < photo.width && py < photo.height)) return -1;
  const o = (py * photo.width + px) * 4;
  return Math.min(photo.data[o], photo.data[o + 1], photo.data[o + 2]);
}

const median = (v: number[]) => {
  const s = v.slice().sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};

function scanEdge(photo: Photo, H: Matrix3x3, x: number, y: number, ux: number, uy: number): Edge | null {
  const steps = 40;
  const inside = RING_MM / 2;
  const span = inside + OUTSIDE_MM;
  const v: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * span - inside;
    let sum = 0;
    for (let side = -1; side <= 1; side++) {
      const g = grayAt(photo, H, x + ux * t - uy * side, y + uy * t + ux * side);
      if (g < 0) return null;
      sum += g;
    }
    v.push(sum / 3);
  }
  const lo = Math.min(v[0], v[1]);
  const hi = Math.max(v[steps], v[steps - 1]);
  if (hi - lo < CONTRAST) return null;
  const rise = (share: number) => v.findIndex((g) => g > lo + share * (hi - lo));
  const mm = span / steps;
  return { off: rise(0.5) * mm - inside, width: (rise(0.9) - rise(0.1)) * mm };
}

function checkMark(photo: Photo, H: Matrix3x3, f: CardFinder): MarkCheck {
  const sides = [
    [f.x0, f.cy, -1, 0],
    [f.x1, f.cy, 1, 0],
    [f.cx, f.y0, 0, -1],
    [f.cx, f.y1, 0, 1],
  ];
  const edges: (Edge | null)[] = [null, null, null, null];
  const widths: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y, ux, uy] = sides[i];
    const e = scanEdge(photo, H, x, y, ux, uy);
    edges[i] = e;
    if (e && Math.abs(e.off) <= EDGE_SLACK_MM) widths.push(e.width);
    if (i + 1 - widths.length >= 2) return { edges, on: false, widths, hollow: 0 };
  }
  const level = (r: number) =>
    median(DIRECTIONS.map(([dx, dy]) => grayAt(photo, H, f.cx + dx * r, f.cy + dy * r)).filter((g) => g >= 0));
  const ring = level(ON_RING);
  const span = level(AROUND) - ring;
  if (span < CONTRAST || level(IN_HOLE) - ring < 0.15 * span) return { edges, on: false, widths, hollow: 0 };
  return { edges, on: true, widths, hollow: (level(0.5) - ring) / span };
}

export function checkMarks(photo: Photo, layout: CardLayout, marks: Quad): MarkCheck[] | null {
  const H = cardToPhoto(layout, marks);
  return H && layout.finders.map((f) => checkMark(photo, H, f));
}

function edgeShift(c: MarkCheck): Shift {
  const axis = (minus: Edge | null, plus: Edge | null) =>
    minus && plus ? (plus.off - minus.off) / 2 : plus ? plus.off : minus ? -minus.off : 0;
  return { dx: axis(c.edges[0], c.edges[1]), dy: axis(c.edges[2], c.edges[3]) };
}

const TEMPLATE = (() => {
  const dark: number[][] = [];
  const bright: number[][] = [];
  const outside = HALF + RING_MM / 2;
  for (const t of [-2, 0, 2]) {
    dark.push([ON_RING, t], [-ON_RING, t], [t, ON_RING], [t, -ON_RING]);
    bright.push([outside, t], [-outside, t], [t, outside], [t, -outside]);
  }
  for (const [dx, dy] of DIRECTIONS) bright.push([dx * IN_HOLE, dy * IN_HOLE]);
  return { dark, bright };
})();

function seek(photo: Photo, H: Matrix3x3, f: CardFinder): Shift | null {
  const level = (points: number[][], x: number, y: number) => {
    let sum = 0;
    for (const [dx, dy] of points) {
      const g = grayAt(photo, H, x + dx, y + dy);
      if (g < 0) return -1;
      sum += g;
    }
    return sum / points.length;
  };
  const tries: { dx: number; dy: number; score: number }[] = [];
  let best = 0;
  for (let dy = -SEEK_MM; dy <= SEEK_MM; dy += SEEK_STEP_MM) {
    for (let dx = -SEEK_MM; dx <= SEEK_MM; dx += SEEK_STEP_MM) {
      const dark = level(TEMPLATE.dark, f.cx + dx, f.cy + dy);
      const bright = level(TEMPLATE.bright, f.cx + dx, f.cy + dy);
      if (dark < 0 || bright < 0) continue;
      tries.push({ dx, dy, score: bright - dark });
      best = Math.max(best, bright - dark);
    }
  }
  if (best < CONTRAST) return null;
  const top = tries.filter((t) => t.score >= 0.85 * best);
  return {
    dx: top.reduce((s, t) => s + t.dx, 0) / top.length,
    dy: top.reduce((s, t) => s + t.dy, 0) / top.length,
  };
}

function pull(photo: Photo, layout: CardLayout, marks: Quad, reach: boolean): Quad {
  let q = marks;
  for (let round = 0; round < 4; round++) {
    const H = cardToPhoto(layout, q);
    if (!H) break;
    const next = q.slice() as Quad;
    let moved = false;
    layout.finders.forEach((f, i) => {
      const c = checkMark(photo, H, f);
      const s = c.on ? edgeShift(c) : reach ? seek(photo, H, f) : null;
      if (!s || Math.hypot(s.dx, s.dy) < 0.05) return;
      next[i] = applyHomography(H, f.cx + s.dx, f.cy + s.dy);
      moved = true;
    });
    if (!moved) break;
    q = next;
  }
  return q;
}

// turned so the mark without a dot comes first
export function settleMarks(photo: Photo, layout: CardLayout, marks: Quad, reach = true): Quad | null {
  let best: Quad | null = null;
  let bestScore = 0;
  for (let turn = 0; turn < 4; turn++) {
    const turned = [0, 1, 2, 3].map((i) => marks[(i + turn) % 4]) as Quad;
    if (!reach && !checkMarks(photo, layout, turned)?.every((c) => c.on)) continue;
    const q = pull(photo, layout, turned, reach);
    const checks = checkMarks(photo, layout, q);
    if (!checks || checks.some((c) => !c.on)) continue;
    const score = checks[0].hollow - Math.max(checks[1].hollow, checks[2].hollow, checks[3].hollow);
    if (!best || score > bestScore + 0.3) {
      best = q;
      bestScore = score;
    }
  }
  return best;
}
