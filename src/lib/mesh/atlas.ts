import { linearToSrgb, srgbToLinear } from '../color/conversion';
import type { MeshTexture } from './contract';
import type { RawModel } from './loadModel';

export interface Part {
  positions: Float32Array;
  uv: Float32Array | null;
  image: MeshTexture | null;
  // tint and colors are linear
  tint: readonly [number, number, number];
  colors: Float32Array | null;
}

export const WHITE: readonly [number, number, number] = [1, 1, 1];

export const ATLAS_MAX = 2048;
const GUTTER = 2;
const MAX_REPEAT = 4;

const TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) TO_LINEAR[i] = srgbToLinear(i / 255);

const byte = (linear: number) => Math.round(Math.min(1, Math.max(0, linearToSrgb(linear))) * 255);

const isWhite = (t: readonly number[]) => t[0] > 0.99 && t[1] > 0.99 && t[2] > 0.99;

const fixed = new WeakSet<MeshTexture>();

export function fillTransparent(tex: MeshTexture): void {
  if (fixed.has(tex)) return;
  fixed.add(tex);
  const { rgba, width, height } = tex;
  const n = width * height;
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let holes = 0;
  for (let i = 0; i < n; i++) {
    if (rgba[i * 4 + 3] >= 8) queue[tail++] = i;
    else holes++;
  }
  if (holes > 0 && tail > 0) {
    const done = new Uint8Array(n);
    for (let i = 0; i < tail; i++) done[queue[i]] = 1;
    const spread = (from: number, to: number) => {
      if (done[to]) return;
      done[to] = 1;
      rgba[to * 4] = rgba[from * 4];
      rgba[to * 4 + 1] = rgba[from * 4 + 1];
      rgba[to * 4 + 2] = rgba[from * 4 + 2];
      queue[tail++] = to;
    };
    while (head < tail) {
      const i = queue[head++];
      const x = i % width;
      if (x > 0) spread(i, i - 1);
      if (x < width - 1) spread(i, i + 1);
      if (i >= width) spread(i, i - width);
      if (i < n - width) spread(i, i + width);
    }
  } else if (tail === 0) {
    for (let i = 0; i < n; i++) rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = 204;
  }
  for (let i = 0; i < n; i++) rgba[i * 4 + 3] = 255;
}

interface Tile {
  image: MeshTexture;
  tint: readonly [number, number, number];
  repU: number;
  repV: number;
  x: number;
  y: number;
  w: number;
  h: number;
  mean: number;
}

function concat(parts: Part[], pick: (p: Part) => Float32Array | null, per: number, tris: number): Float32Array {
  const out = new Float32Array(tris * per);
  let at = 0;
  for (const p of parts) {
    const a = pick(p);
    if (a) out.set(a, at);
    at += (p.positions.length / 9) * per;
  }
  return out;
}

function span(uv: Float32Array, o: number, axis: number): { shift: number; reps: number } {
  const a = uv[o + axis], b = uv[o + 2 + axis], c = uv[o + 4 + axis];
  const shift = Math.floor(Math.min(a, b, c));
  const reach = Math.max(a, b, c) - shift;
  if (!Number.isFinite(reach)) return { shift: 0, reps: Infinity };
  return { shift, reps: Math.max(1, Math.ceil(reach - 1e-5)) };
}

function meanColor(tile: Tile): [number, number, number] {
  const d = tile.image.rgba;
  const n = tile.image.width * tile.image.height;
  const step = Math.max(1, Math.floor(n / 65536));
  let r = 0, g = 0, b = 0, c = 0;
  for (let i = 0; i < n; i += step, c++) {
    r += TO_LINEAR[d[i * 4]];
    g += TO_LINEAR[d[i * 4 + 1]];
    b += TO_LINEAR[d[i * 4 + 2]];
  }
  return [(r / c) * tile.tint[0], (g / c) * tile.tint[1], (b / c) * tile.tint[2]];
}

function pack(tiles: Tile[], scale: number, solids: number): { width: number; height: number } | null {
  let area = solids;
  let widest = 1;
  for (const t of tiles) {
    t.w = Math.max(1, Math.round(t.image.width * t.repU * scale));
    t.h = Math.max(1, Math.round(t.image.height * t.repV * scale));
    area += (t.w + 2 * GUTTER) * (t.h + 2 * GUTTER);
    widest = Math.max(widest, t.w + 2 * GUTTER);
  }
  if (widest > ATLAS_MAX) return null;
  const width = Math.min(ATLAS_MAX, Math.max(widest, Math.ceil(Math.sqrt(area) * 1.1)));
  let x = 0;
  let y = Math.ceil(solids / width);
  let shelf = 0;
  for (const t of [...tiles].sort((a, b) => b.h - a.h)) {
    if (x + t.w + 2 * GUTTER > width) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    t.x = x + GUTTER;
    t.y = y + GUTTER;
    x += t.w + 2 * GUTTER;
    shelf = Math.max(shelf, t.h + 2 * GUTTER);
  }
  const height = y + shelf;
  return height > ATLAS_MAX ? null : { width, height };
}

function drawTile(out: Uint8ClampedArray, width: number, t: Tile) {
  const src = t.image;
  const lut = [0, 1, 2].map((c) => {
    const l = new Uint8Array(256);
    for (let i = 0; i < 256; i++) l[i] = isWhite(t.tint) ? i : byte(TO_LINEAR[i] * t.tint[c]);
    return l;
  });
  const sw = src.width * t.repU;
  const sh = src.height * t.repV;
  const fx = sw / t.w;
  const fy = sh / t.h;
  const cols = new Int32Array(t.w + 2 * GUTTER);
  for (let i = 0; i < cols.length; i++) cols[i] = Math.min(t.w - 1, Math.max(0, i - GUTTER));
  for (let j = -GUTTER; j < t.h + GUTTER; j++) {
    const ty = Math.min(t.h - 1, Math.max(0, j));
    const y0 = Math.floor(ty * fy);
    const y1 = Math.max(y0 + 1, Math.floor((ty + 1) * fy));
    let o = ((t.y + j) * width + t.x - GUTTER) * 4;
    for (let i = 0; i < cols.length; i++, o += 4) {
      const x0 = Math.floor(cols[i] * fx);
      const x1 = Math.max(x0 + 1, Math.floor((cols[i] + 1) * fx));
      let r = 0, g = 0, b = 0;
      for (let y = y0; y < y1; y++) {
        const row = (y % src.height) * src.width;
        for (let x = x0; x < x1; x++) {
          const s = (row + (x % src.width)) * 4;
          r += src.rgba[s];
          g += src.rgba[s + 1];
          b += src.rgba[s + 2];
        }
      }
      const n = (x1 - x0) * (y1 - y0);
      out[o] = lut[0][Math.round(r / n)];
      out[o + 1] = lut[1][Math.round(g / n)];
      out[o + 2] = lut[2][Math.round(b / n)];
      out[o + 3] = 255;
    }
  }
}

export function assemble(parts: Part[]): RawModel {
  const tris = parts.reduce((n, p) => n + p.positions.length / 9, 0);
  const positions = concat(parts, (p) => p.positions, 9, tris);
  for (const p of parts) if (p.image) fillTransparent(p.image);
  const pictured = (p: Part): p is Part & { uv: Float32Array; image: MeshTexture } => !!p.image && !!p.uv;

  if (parts.every((p) => !pictured(p) && !p.colors && isWhite(p.tint))) {
    const uv = parts.every((p) => p.uv) ? concat(parts, (p) => p.uv, 6, tris) : null;
    return { positions, uv, texture: null, packed: false };
  }

  const first = parts[0].image;
  let direct = !!first && parts.every((p) => pictured(p) && p.image === first && isWhite(p.tint));
  for (const p of parts) {
    if (!direct || !p.uv) break;
    for (let o = 0; o < p.uv.length; o += 6) {
      if (span(p.uv, o, 0).reps > 1 || span(p.uv, o, 1).reps > 1) {
        direct = false;
        break;
      }
    }
  }
  if (direct && first) {
    const uv = concat(parts, (p) => p.uv, 6, tris);
    for (let o = 0; o < uv.length; o += 6) {
      for (let c = 0; c < 2; c++) {
        const { shift } = span(uv, o, c);
        if (shift !== 0) for (let k = 0; k < 3; k++) uv[o + k * 2 + c] -= shift;
      }
    }
    return { positions, uv, texture: first, packed: false };
  }

  const solids = new Map<number, number>();
  const solid = (r: number, g: number, b: number) => {
    const key = (byte(r) << 16) | (byte(g) << 8) | byte(b);
    let i = solids.get(key);
    if (i === undefined) {
      i = solids.size;
      solids.set(key, i);
    }
    return i;
  };

  const tiles: Tile[] = [];
  const tileOf = (p: Part & { image: MeshTexture }) => {
    let t = tiles.find((q) => q.image === p.image && q.tint.every((v, i) => Math.abs(v - p.tint[i]) < 1 / 512));
    if (!t) {
      t = { image: p.image, tint: p.tint, repU: 1, repV: 1, x: 0, y: 0, w: 0, h: 0, mean: -1 };
      tiles.push(t);
    }
    return t;
  };

  // tile index, or -1 - solid texel
  const where = new Int32Array(tris);
  let tri = 0;
  for (const p of parts) {
    const count = p.positions.length / 9;
    if (pictured(p)) {
      const tile = tileOf(p);
      const index = tiles.indexOf(tile);
      for (let t = 0; t < count; t++, tri++) {
        const u = span(p.uv, t * 6, 0).reps;
        const v = span(p.uv, t * 6, 1).reps;
        if (u <= MAX_REPEAT && v <= MAX_REPEAT) {
          tile.repU = Math.max(tile.repU, u);
          tile.repV = Math.max(tile.repV, v);
          where[tri] = index;
        } else {
          if (tile.mean < 0) tile.mean = solid(...meanColor(tile));
          where[tri] = -1 - tile.mean;
        }
      }
    } else {
      const c = p.colors;
      const flat = c ? -1 : solid(p.tint[0], p.tint[1], p.tint[2]);
      for (let t = 0; t < count; t++, tri++) {
        where[tri] = -1 - (c ? solid(c[t * 3] * p.tint[0], c[t * 3 + 1] * p.tint[1], c[t * 3 + 2] * p.tint[2]) : flat);
      }
    }
  }

  let width = Math.max(1, Math.ceil(Math.sqrt(solids.size)));
  let height = Math.max(1, Math.ceil(solids.size / width));
  if (tiles.length > 0) {
    let size: { width: number; height: number } | null = null;
    for (let scale = 1; !size; scale *= 0.84) size = pack(tiles, scale, solids.size);
    ({ width, height } = size);
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (const [key, i] of solids) {
    rgba[i * 4] = key >> 16;
    rgba[i * 4 + 1] = (key >> 8) & 255;
    rgba[i * 4 + 2] = key & 255;
    rgba[i * 4 + 3] = 255;
  }
  for (const t of tiles) drawTile(rgba, width, t);

  const uv = new Float32Array(tris * 6);
  tri = 0;
  for (const p of parts) {
    const count = p.positions.length / 9;
    for (let t = 0; t < count; t++, tri++) {
      const o = tri * 6;
      const w = where[tri];
      if (w < 0) {
        const i = -1 - w;
        const u = ((i % width) + 0.5) / width;
        const v = (Math.floor(i / width) + 0.5) / height;
        for (let k = 0; k < 3; k++) {
          uv[o + k * 2] = u;
          uv[o + k * 2 + 1] = v;
        }
        continue;
      }
      const tile = tiles[w];
      const src = p.uv as Float32Array;
      const su = span(src, t * 6, 0).shift;
      const sv = span(src, t * 6, 1).shift;
      for (let k = 0; k < 3; k++) {
        uv[o + k * 2] = (tile.x + ((src[t * 6 + k * 2] - su) * tile.w) / tile.repU) / width;
        uv[o + k * 2 + 1] = (tile.y + ((src[t * 6 + k * 2 + 1] - sv) * tile.h) / tile.repV) / height;
      }
    }
  }
  return { positions, uv, texture: { rgba, width, height }, packed: true };
}
