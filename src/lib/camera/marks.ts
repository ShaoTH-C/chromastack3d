import { PATCH_MM, RING_MM, type CardLayout } from '../calibration/card';
import type { Point2, Quad } from './homography';
import { settleMarks } from './rings';

export interface Photo {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
  // Display P3 numbers instead of sRGB
  p3?: boolean;
}

interface Blob {
  area: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  label: number;
}

const DARK = 0.62;
const MAX_CANDIDATES = 14;
const COARSE = 800;
const RAYS = 16;
const RING_AREA_MM2 = PATCH_MM ** 2 - (PATCH_MM - 2 * RING_MM) ** 2;
// in half widths of the hole
const TO_WHITE = 2.3;

function darkMask(photo: Photo, reach = 8): { gray: Uint8Array; mask: Uint8Array } {
  const { width: w, height: h, data } = photo;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    gray[i] = Math.min(data[j], data[j + 1], data[j + 2]);
  }
  const tile = Math.max(3, Math.round(Math.max(w, h) / 120));
  const tw = Math.ceil(w / tile);
  const th = Math.ceil(h / tile);
  const mean = new Float32Array(tw * th);
  for (let ty = 0; ty < th; ty++) {
    for (let tx = 0; tx < tw; tx++) {
      let s = 0;
      let n = 0;
      for (let y = ty * tile; y < Math.min(h, (ty + 1) * tile); y++) {
        for (let x = tx * tile; x < Math.min(w, (tx + 1) * tile); x++) {
          s += gray[y * w + x];
          n++;
        }
      }
      mean[ty * tw + tx] = s / n;
    }
  }
  const rowMax = new Float32Array(tw * th);
  for (let ty = 0; ty < th; ty++) {
    for (let tx = 0; tx < tw; tx++) {
      let m = 0;
      for (let x = Math.max(0, tx - reach); x <= Math.min(tw - 1, tx + reach); x++) m = Math.max(m, mean[ty * tw + x]);
      rowMax[ty * tw + tx] = m;
    }
  }
  const mask = new Uint8Array(w * h);
  for (let ty = 0; ty < th; ty++) {
    for (let tx = 0; tx < tw; tx++) {
      let m = 0;
      for (let y = Math.max(0, ty - reach); y <= Math.min(th - 1, ty + reach); y++) m = Math.max(m, rowMax[y * tw + tx]);
      const limit = DARK * m;
      for (let y = ty * tile; y < Math.min(h, (ty + 1) * tile); y++) {
        for (let x = tx * tile; x < Math.min(w, (tx + 1) * tile); x++) {
          if (gray[y * w + x] < limit) mask[y * w + x] = 1;
        }
      }
    }
  }
  return { gray, mask };
}

function shrink(photo: Photo, factor: number): Photo {
  const w = Math.floor(photo.width / factor);
  const h = Math.floor(photo.height / factor);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let dy = 0; dy < factor; dy++) {
          for (let dx = 0; dx < factor; dx++) {
            s += photo.data[((y * factor + dy) * photo.width + x * factor + dx) * 4 + c];
          }
        }
        data[(y * w + x) * 4 + c] = s / (factor * factor);
      }
      data[(y * w + x) * 4 + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function components(mask: Uint8Array, w: number, h: number): { labels: Int32Array; blobs: Blob[] } {
  const labels = new Int32Array(w * h);
  const blobs: Blob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || labels[start]) continue;
    const label = blobs.length + 1;
    const b: Blob = { area: 0, x0: w, y0: h, x1: 0, y1: 0, cx: 0, cy: 0, label };
    labels[start] = label;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      b.area++;
      b.cx += x;
      b.cy += y;
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      if (y > b.y1) b.y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = ny * w + nx;
          if (mask[n] && !labels[n]) {
            labels[n] = label;
            stack.push(n);
          }
        }
      }
    }
    b.cx /= b.area;
    b.cy /= b.area;
    blobs.push(b);
  }
  return { labels, blobs };
}

function isRing(b: Blob, labels: Int32Array, gray: Uint8Array, w: number, h: number, maxSize: number): boolean {
  const bw = b.x1 - b.x0 + 1;
  const bh = b.y1 - b.y0 + 1;
  const size = Math.max(bw, bh);
  if (b.area < 24 || size < 9 || size > maxSize || bw > 2.2 * bh || bh > 2.2 * bw) return false;
  if (b.area < 0.12 * bw * bh) return false;
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? y * w + x : -1);
  const labelAt = (i: number) => (i < 0 ? 0 : labels[i]);
  if (labelAt(at(Math.round(b.cx), Math.round(b.cy))) === b.label) return false;
  const depths: number[] = [];
  let ring = 0;
  let white = 0;
  for (let k = 0; k < RAYS; k++) {
    const dx = Math.cos((k * 2 * Math.PI) / RAYS);
    const dy = Math.sin((k * 2 * Math.PI) / RAYS);
    const along = (t: number) => at(Math.round(b.cx + dx * t), Math.round(b.cy + dy * t));
    let hit = 1;
    while (hit <= size && labelAt(along(hit)) !== b.label) hit++;
    if (hit > size) continue;
    let exit = hit + 1;
    while (labelAt(along(exit)) === b.label) exit++;
    const out = along(hit * TO_WHITE);
    if (out < 0) continue;
    depths.push(hit / exit);
    ring += gray[along((hit + exit - 1) / 2)];
    white += gray[out];
  }
  if (depths.length < RAYS - 2) return false;
  if ((white - ring) / depths.length < 20) return false;
  depths.sort((p, q) => p - q);
  const depth = depths[depths.length >> 1];
  // the hole is 0.6 of the mark
  return depth > 0.4 && depth < 0.8;
}

const cross = (o: Point2, a: Point2, b: Point2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function clockwise(pts: Blob[]): Blob[] {
  const mx = pts.reduce((s, p) => s + p.cx, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.cy, 0) / pts.length;
  return pts.slice().sort((a, b) => Math.atan2(a.cy - my, a.cx - mx) - Math.atan2(b.cy - my, b.cx - mx));
}

function quads(rings: Blob[], layout: CardLayout): Quad[] {
  const [a, b, c] = layout.finders;
  const expected = (Math.hypot(b.cx - a.cx, b.cy - a.cy) * Math.hypot(c.cx - b.cx, c.cy - b.cy)) / RING_AREA_MM2;
  const out: { q: Quad; area: number }[] = [];
  const n = rings.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        for (let l = k + 1; l < n; l++) {
          const four = [rings[i], rings[j], rings[k], rings[l]];
          const areas = four.map((r) => r.area);
          if (Math.max(...areas) > 4 * Math.min(...areas)) continue;
          const q = clockwise(four).map((r) => ({ x: r.cx, y: r.cy })) as Quad;
          let convex = true;
          let twice = 0;
          for (let s = 0; s < 4; s++) {
            if (cross(q[s], q[(s + 1) % 4], q[(s + 2) % 4]) <= 0) convex = false;
            twice += q[s].x * q[(s + 1) % 4].y - q[(s + 1) % 4].x * q[s].y;
          }
          if (!convex) continue;
          const spread = twice / 2 / (areas.reduce((s, v) => s + v, 0) / 4);
          if (spread < 0.4 * expected || spread > 2.5 * expected) continue;
          out.push({ q, area: twice });
        }
      }
    }
  }
  return out.sort((p, r) => r.area - p.area).map((o) => o.q);
}

function marksAt(photo: Photo, layout: CardLayout): Quad | null {
  const { width: w, height: h } = photo;
  const { gray, mask } = darkMask(photo);
  const { labels, blobs } = components(mask, w, h);
  const rings = blobs
    .filter((b) => isRing(b, labels, gray, w, h, Math.max(w, h) / 3))
    .sort((p, q) => q.area - p.area)
    .slice(0, MAX_CANDIDATES);
  for (const q of quads(rings, layout)) {
    const settled = settleMarks(photo, layout, q, false);
    if (settled) return settled;
  }
  return null;
}

export function findMarks(photo: Photo, layout: CardLayout): Quad | null {
  // print lines break up the rings at full size
  const factor = Math.round(Math.max(photo.width, photo.height) / COARSE);
  let found = factor >= 2 ? marksAt(shrink(photo, factor), layout) : null;
  if (found) found = found.map((p) => ({ x: (p.x + 0.5) * factor - 0.5, y: (p.y + 0.5) * factor - 0.5 })) as Quad;
  found ??= marksAt(photo, layout);
  return found && (settleMarks(photo, layout, found) ?? found);
}

export function snapToMark(photo: Photo, near: Point2, reach: number): Point2 | null {
  const x0 = Math.max(0, Math.round(near.x - reach));
  const y0 = Math.max(0, Math.round(near.y - reach));
  const w = Math.min(photo.width, Math.round(near.x + reach)) - x0;
  const h = Math.min(photo.height, Math.round(near.y + reach)) - y0;
  if (w < 12 || h < 12) return null;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const from = ((y0 + y) * photo.width + x0) * 4;
    data.set(photo.data.subarray(from, from + w * 4), y * w * 4);
  }
  // One white level for the window, or a pale patch looks like a ring
  const { gray, mask } = darkMask({ width: w, height: h, data }, Math.max(w, h));
  const { labels, blobs } = components(mask, w, h);
  let best: Point2 | null = null;
  let bestD = Infinity;
  for (const b of blobs) {
    if (!isRing(b, labels, gray, w, h, Math.max(w, h) * 0.8)) continue;
    const d = Math.hypot(b.cx + x0 - near.x, b.cy + y0 - near.y);
    if (d < bestD) {
      bestD = d;
      best = { x: b.cx + x0, y: b.cy + y0 };
    }
  }
  return best;
}
