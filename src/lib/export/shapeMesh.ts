import { Earcut } from 'three/src/extras/Earcut.js';
import { ringArea2, type Shapes } from '../image/outlines';

export function samePlace(s: Shapes, shape: number): Int32Array {
  const first = s.ringStart[s.shapeStart[shape]];
  const end = s.ringStart[s.shapeStart[shape + 1]];
  const out = new Int32Array(end - first);
  const seen = new Map<number, number>();
  for (let p = first; p < end; p++) {
    const key = Math.round(s.points[p * 2] * 64) * 0x200000 + Math.round(s.points[p * 2 + 1] * 64);
    const at = seen.get(key);
    if (at === undefined) seen.set(key, p);
    out[p - first] = at ?? p;
  }
  return out;
}

export function triangulate(s: Shapes, shape: number): number[] | null {
  const r0 = s.shapeStart[shape];
  const r1 = s.shapeStart[shape + 1];
  const first = s.ringStart[r0];
  const xy = s.points.slice(first * 2, s.ringStart[r1] * 2);
  const same = samePlace(s, shape).map((p) => p - first);
  const n = same.length;
  const sides = new Set<number>();
  const flat: number[] = [];
  const body: number[] = [];
  const holes: number[] = [];
  let area2 = 0;
  for (let r = r0; r < r1; r++) {
    const ring = Array.from(same.subarray(s.ringStart[r] - first, s.ringStart[r + 1] - first));
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      if (p === q || sides.delete(q * n + p)) continue;
      if (sides.has(p * n + q)) return null;
      sides.add(p * n + q);
    }
    area2 -= ringArea2(s, r);
    const bent = dropInLine(xy, ring, flat);
    if (bent.length > 0 && r > r0) {
      if (body.length === 0) return null;
      holes.push(body.length);
    }
    for (const p of bent) body.push(p);
  }
  if (area2 < 0) return null;
  // holes that line up trip Earcut, a nudge helps
  for (const nudge of [0, 1e-3, 4e-3]) {
    const moved = new Array<number>(body.length * 2);
    body.forEach((p, i) => {
      for (const k of [0, 1]) moved[i * 2 + k] = xy[p * 2 + k] + nudge * (((p * 2 + k) * 0.618034) % 1 - 0.5);
    });
    const fan = new Fan(xy, n);
    let fits = true;
    for (let t = 0; t < flat.length; t += 3) fits &&= fan.add(flat[t], flat[t + 1], flat[t + 2]);
    const raw = Earcut.triangulate(moved, holes, 2);
    for (let t = 0; t < raw.length; t += 3) {
      const back = turn(moved, raw[t], raw[t + 1], raw[t + 2]) > 0;
      fits &&= fan.add(body[raw[t]], body[raw[back ? t + 2 : t + 1]], body[raw[back ? t + 1 : t + 2]]);
    }
    if (fits && fan.meets(sides) && fan.unfold() <= 1e-3 * area2) return fan.tris.map((p) => p + first);
  }
  return null;
}

// Earcut loses points in line, each goes out as a flat triangle instead
function dropInLine(xy: number[], ring: number[], flat: number[]): number[] {
  let left = ring.length;
  const prev = ring.map((_, i) => (i + left - 1) % left);
  const next = ring.map((_, i) => (i + 1) % left);
  let i = 0;
  for (let checked = 0; left > 2 && checked < left; ) {
    const a = ring[prev[i]];
    const b = ring[i];
    const c = ring[next[i]];
    if (a !== b && b !== c && turn(xy, a, b, c) !== 0) {
      checked++;
      i = next[i];
      continue;
    }
    if (a !== b && b !== c && a !== c) flat.push(a, b, c);
    next[prev[i]] = next[i];
    prev[next[i]] = prev[i];
    i = prev[i];
    left--;
    checked = Math.max(0, Math.min(checked - 1, left - 2));
  }
  const out: number[] = [];
  if (left > 2) for (; out.length < left; i = next[i]) out.push(ring[i]);
  return out;
}

// twice the area, negative for the triangles of an outline
const turn = (xy: number[], a: number, b: number, c: number): number =>
  (xy[b * 2] - xy[a * 2]) * (xy[c * 2 + 1] - xy[a * 2 + 1]) - (xy[c * 2] - xy[a * 2]) * (xy[b * 2 + 1] - xy[a * 2 + 1]);

class Fan {
  tris: number[] = [];
  private edges = new Map<number, number>();
  constructor(
    private xy: number[],
    private n: number,
  ) {}

  private put(t: number, a: number, b: number, c: number) {
    this.tris[t] = a;
    this.tris[t + 1] = b;
    this.tris[t + 2] = c;
    this.edges.set(a * this.n + b, t).set(b * this.n + c, t).set(c * this.n + a, t);
  }

  add(a: number, b: number, c: number): boolean {
    if (a === b || b === c || c === a) return true;
    const { edges, n } = this;
    if (edges.has(a * n + b) || edges.has(b * n + c) || edges.has(c * n + a)) return false;
    this.put(this.tris.length, a, b, c);
    return true;
  }

  meets(sides: Set<number>): boolean {
    const { edges, n } = this;
    let open = 0;
    for (const e of edges.keys()) {
      if (edges.has((e % n) * n + Math.floor(e / n))) continue;
      if (!sides.has(e)) return false;
      open++;
    }
    return open === sides.size;
  }

  unfold(): number {
    const { tris, edges, xy, n } = this;
    const flat: number[] = [];
    for (let t = 0; t < tris.length; t += 3) if (turn(xy, tris[t], tris[t + 1], tris[t + 2]) >= 0) flat.push(t);
    for (let left = 8 * flat.length; left > 0 && flat.length > 0; left--) {
      const t = flat.pop()!;
      if (turn(xy, tris[t], tris[t + 1], tris[t + 2]) < 0) continue;
      const length = (e: number) => {
        const a = tris[t + e] * 2;
        const b = tris[t + ((e + 1) % 3)] * 2;
        return Math.hypot(xy[a] - xy[b], xy[a + 1] - xy[b + 1]);
      };
      const e = [0, 1, 2].reduce((best, k) => (length(k) > length(best) ? k : best));
      const q = tris[t + e];
      const r = tris[t + ((e + 1) % 3)];
      const p = tris[t + ((e + 2) % 3)];
      const other = edges.get(r * n + q);
      if (other === undefined) continue;
      const x = tris[other] + tris[other + 1] + tris[other + 2] - q - r;
      if (x === p || edges.has(p * n + x) || edges.has(x * n + p)) continue;
      edges.delete(q * n + r);
      edges.delete(r * n + q);
      this.put(t, r, p, x);
      this.put(other, p, q, x);
      flat.push(t, other);
    }
    let folded = 0;
    for (let t = 0; t < tris.length; t += 3) folded += Math.max(0, turn(xy, tris[t], tris[t + 1], tris[t + 2]));
    return folded;
  }
}
