import { describe, expect, it } from 'vitest';
import { ringArea2, shapesOf, traceOutlines, type Shapes } from '../outlines';

function paint(w: number, h: number, fn: (x: number, y: number) => number) {
  const labels = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) labels[y * w + x] = fn(x + 0.5, y + 0.5);
  return labels;
}

const only = (label: number, count = 8) => Uint8Array.from({ length: count }, (_, i) => Number(i === label));

function area(s: Shapes): number {
  let sum = 0;
  for (let r = 0; r + 1 < s.ringStart.length; r++) sum -= ringArea2(s, r) / 2;
  return sum;
}

function ring(s: Shapes, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let p = s.ringStart[r]; p < s.ringStart[r + 1]; p++) out.push([s.points[p * 2], s.points[p * 2 + 1]]);
  return out;
}

function blobs(w: number, h: number) {
  const labels = paint(w, h, (x, y) => {
    const v = Math.sin(x * 0.21) + Math.cos(y * 0.17 + x * 0.05) + Math.sin((x + y) * 0.11);
    return v > 1 ? 0 : v > 0 ? 1 : v > -1 ? 2 : 3;
  });
  const mask = Uint8Array.from(paint(w, h, (x, y) => (Math.hypot(x - w, y) < h * 0.4 ? 0 : 1)));
  return { labels, mask };
}

describe('traceOutlines', () => {
  it('splits the picture between its labels without gap or overlap', () => {
    const W = 90;
    const H = 60;
    const { labels, mask } = blobs(W, H);
    const o = traceOutlines(W, H, labels, mask);
    let total = 0;
    for (let l = 0; l < 4; l++) {
      const cells = labels.reduce((n, v, i) => n + Number(v === l && mask[i] === 1), 0);
      const a = area(shapesOf(o, only(l)));
      expect(Math.abs(a - cells)).toBeLessThan(0.03 * cells + 4);
      total += a;
    }
    expect(total / mask.reduce((n, v) => n + v, 0)).toBeCloseTo(1, 2);

    const whole = traceOutlines(W, H, labels);
    total = 0;
    for (let l = 0; l < 4; l++) total += area(shapesOf(whole, only(l)));
    expect(total).toBe(W * H);
  });

  it('keeps every point within a cell of the border between two cells', () => {
    const W = 60;
    const H = 40;
    const { labels, mask } = blobs(W, H);
    const at = (x: number, y: number) =>
      x < 0 || y < 0 || x >= W || y >= H ? -2 : mask[y * W + x] ? labels[y * W + x] : -1;
    const mids: number[] = [];
    for (let y = 0; y <= H; y++) {
      for (let x = 0; x <= W; x++) {
        if (at(x, y - 1) !== at(x, y)) mids.push(x + 0.5, y);
        if (at(x - 1, y) !== at(x, y)) mids.push(x, y + 0.5);
      }
    }
    const o = traceOutlines(W, H, labels, mask);
    let worst = 0;
    for (let p = 0; p < o.points.length; p += 2) {
      let near = Infinity;
      for (let m = 0; m < mids.length; m += 2) {
        near = Math.min(near, Math.hypot(mids[m] - o.points[p], mids[m + 1] - o.points[p + 1]));
      }
      worst = Math.max(worst, near);
    }
    expect(worst).toBeLessThanOrEqual(0.76);
  });

  it('leaves a rectangle its four corners', () => {
    const o = traceOutlines(30, 20, paint(30, 20, (x, y) => (x > 8 && x < 20 && y > 5 && y < 14 ? 1 : 0)));
    const s = shapesOf(o, only(1));
    expect(ring(s, 0).sort((a, b) => a[0] - b[0] || a[1] - b[1])).toEqual([[8, 5], [8, 14], [20, 5], [20, 14]]);
  });

  it('draws a slanted edge as one straight line', () => {
    const W = 120;
    const H = 80;
    const line = (x: number) => 12.3 + 0.37 * x;
    const o = traceOutlines(W, H, paint(W, H, (x, y) => (y < line(x) ? 0 : 1)));
    const cut = o.left.findIndex((l, a) => l >= 0 && o.right[a] >= 0);
    const pts = Array.from(o.points.slice(o.arcStart[cut] * 2, o.arcStart[cut + 1] * 2));
    expect(pts.length / 2).toBeLessThanOrEqual(4);
    for (let p = 0; p < pts.length; p += 2) expect(Math.abs(pts[p + 1] - line(pts[p]))).toBeLessThan(0.6);
  });

  it('draws a disc round', () => {
    const R = 40.3;
    const o = traceOutlines(100, 100, paint(100, 100, (x, y) => (Math.hypot(x - 50.2, y - 49.6) < R ? 1 : 0)));
    const s = shapesOf(o, only(1));
    expect(s.shapeStart).toEqual([0, 1]);
    expect(area(s) / (Math.PI * R * R)).toBeCloseTo(1, 2);
    const pts = ring(s, 0);
    expect(pts.length).toBeLessThan(90);
    for (const [x, y] of pts) expect(Math.abs(Math.hypot(x - 50.2, y - 49.6) - R)).toBeLessThan(0.5);
    // no bend sharper than a 20-gon's
    for (let i = 0; i < pts.length; i++) {
      const [a, b, c] = [pts[i], pts[(i + 1) % pts.length], pts[(i + 2) % pts.length]];
      const turn = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
      expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))).toBeLessThan(0.32);
    }
  });

  it('keeps pixel art on the lattice', () => {
    const art = [0, 1, 1, 2, 0, 0, 2, 2, 1, 0, 2, 1, 1, 1, 0, 2, 2, 0, 0, 1, 0, 2, 1, 1, 0];
    const K = 4;
    const W = 5 * K;
    const labels = paint(W, W, (x, y) => art[Math.floor(y / K) * 5 + Math.floor(x / K)]);
    const o = traceOutlines(W, W, labels);
    expect(Array.from(o.points).every((v) => Number.isInteger(v) && v % K === 0)).toBe(true);
    for (let l = 0; l < 3; l++) {
      expect(area(shapesOf(o, only(l)))).toBe(art.filter((v) => v === l).length * K * K);
    }
  });

  it('gives a ring its hole, outline first', () => {
    const o = traceOutlines(60, 60, paint(60, 60, (x, y) => {
      const r = Math.hypot(x - 30, y - 30);
      return r < 25 && r > 12 ? 1 : 0;
    }));
    const s = shapesOf(o, only(1));
    expect(s.shapeStart).toEqual([0, 2]);
    expect(ringArea2(s, 0)).toBeLessThan(0);
    expect(ringArea2(s, 1)).toBeGreaterThan(0);
    expect(area(s) / (Math.PI * (25 * 25 - 12 * 12))).toBeCloseTo(1, 1);
    expect(shapesOf(o, only(0)).shapeStart).toEqual([0, 2, 3]);
  });

  it('keeps squares that touch at a corner apart', () => {
    const o = traceOutlines(12, 12, paint(12, 12, (x, y) => ((x < 6) === (y < 6) ? 1 : 0)));
    for (const l of [0, 1]) {
      const s = shapesOf(o, only(l));
      expect(s.shapeStart).toEqual([0, 1, 2]);
      expect(ring(s, 0)).toHaveLength(4);
      expect(area(s)).toBe(72);
    }
  });

  it('handles a single cell, a single label and an empty picture', () => {
    const one = shapesOf(traceOutlines(1, 1, [0]), only(0));
    expect(ring(one, 0)).toHaveLength(4);
    expect(area(one)).toBe(1);
    const flat = shapesOf(traceOutlines(7, 3, new Int32Array(21)), only(0));
    expect(ring(flat, 0)).toHaveLength(4);
    expect(area(flat)).toBe(21);
    const none = traceOutlines(5, 4, new Int32Array(20), new Uint8Array(20));
    expect(shapesOf(none, only(0)).shapeStart).toEqual([0]);
  });

  it('cuts cleanly along rows that print nothing', () => {
    const mask = Uint8Array.from(paint(20, 12, (_x, y) => (y > 4 && y < 8 ? 0 : 1)));
    const s = shapesOf(traceOutlines(20, 12, new Int32Array(240), mask), only(0));
    expect(s.shapeStart).toEqual([0, 1, 2]);
    expect(area(s)).toBe(20 * 8);
  });

  it('gives the same lines for the same picture', () => {
    const { labels, mask } = blobs(70, 50);
    const a = traceOutlines(70, 50, labels, mask);
    const b = traceOutlines(70, 50, labels, mask);
    expect(a.points).toEqual(b.points);
    expect(a.arcStart).toEqual(b.arcStart);
  });
});
