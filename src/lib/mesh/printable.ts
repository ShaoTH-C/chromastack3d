import {
  PURGE_GRAMS_PER_CHANGE,
  paceOf,
  type PrintPlan,
} from '../export/printPlan';
import type { Printer } from '../export/bambuProject';
import { fmt, slotFilaments, writeBambu3mf, type PackagePart } from '../export/threeMf';
import type { Filament } from '../color/mixing';
import { DEFAULT_NOZZLE, firstLayer, lineWidth, type Material } from '../slicer';
import type { UnwrapMode } from './contract';
import { texelLookup } from './colorMap';
import { SHELL_MM, countToolChanges } from './wallMix';
import { weld } from './weld';

export interface PrintableInput {
  positions: Float32Array;
  size: [number, number, number];
  uv: Float32Array | null;
  wrap: UnwrapMode | null;
  texWidth: number;
  texHeight: number;
  texelToBin: Uint8Array;
  // slot per layer, flat runs inward from the face
  bins: { wall: number[]; flat: number[] }[];
  base: number;
  layerStep: number;
  nozzle?: number;
}

export interface PrintStats {
  layers: number;
  layerMasks: Uint8Array;
  layerCells: Uint32Array;
  solidCells: number;
  toolChanges: number;
  flatZ: number[];
  openRows: number;
  cellMm: number;
}

const NONE = 255;
const SLOTS = 8;
const FLAT_SHARE = 0.08;
const MIN_FLAT_MM2 = 4;
const SPECK_MM2 = 1.5;
const FACE_EDGE_MM = 1.0;
const SLOPE_COS = 0.5;
// event depths: recipe layers, then the shell, then cells copied from a neighbour
const SHELL_DEPTH = 100;
const COPIED = 254;
// row crossings carry their segment number in the low bits
const SEG_SPAN = 4194304;
const SEG_MASK = SEG_SPAN - 1;

export function cellSize(size: readonly [number, number, number], nozzle = DEFAULT_NOZZLE): number {
  return Math.min(0.8, Math.max(nozzle, Math.max(size[0], size[1]) / 200));
}

export function gridOf(size: readonly [number, number, number], nozzle?: number) {
  const cell = cellSize(size, nozzle);
  const w = Math.ceil(size[0] / cell) + 2;
  const h = Math.ceil(size[1] / cell) + 2;
  return { cell, w, h, ox: (-w * cell) / 2, oy: (-h * cell) / 2 };
}

// one layer of a slope shows step / tan(slope) wide, a line has to fit on it
export function flatCos(step: number, nozzle = DEFAULT_NOZZLE): number {
  return 1 / Math.hypot(1, step / (nozzle + 0.05));
}

export function layerMid(k: number, step: number, firstMm = firstLayer()): number {
  return k === 0 ? firstMm / 2 : firstMm + (k - 0.5) * step;
}

export function layerTop(k: number, step: number, firstMm = firstLayer()): number {
  return firstMm + k * step;
}

export function layerCount(height: number, step: number, firstMm = firstLayer()): number {
  let n = 1;
  while (layerMid(n, step, firstMm) < height - 1e-6) n++;
  return n;
}

function layerBelow(z: number, step: number, firstMm: number): number {
  if (z <= firstMm / 2) return -1;
  let k = Math.max(0, Math.ceil((z - firstMm) / step + 0.5) - 1);
  while (k > 0 && layerMid(k, step, firstMm) >= z) k--;
  while (layerMid(k + 1, step, firstMm) < z) k++;
  return k;
}

function layerAbove(z: number, step: number, firstMm: number): number {
  let k = Math.max(0, Math.floor((z - firstMm) / step + 0.5));
  while (k > 0 && layerMid(k - 1, step, firstMm) > z) k--;
  while (layerMid(k, step, firstMm) <= z) k++;
  return k;
}

export class Boxes {
  // x0, x1, y0, y1 in cells, z0, z1 in mm
  readonly bySlot: number[][] = Array.from({ length: SLOTS }, () => []);
  private open = new Map<number, number>();
  private lastLayer = -2;

  constructor(private readonly w: number, private readonly h: number) {}

  addLayer(k: number, grid: Uint8Array, skip: number, zLow: number, zHigh: number) {
    const { w, h } = this;
    const rx0: number[] = [];
    const rx1: number[] = [];
    const ry0: number[] = [];
    const ry1: number[] = [];
    const rf: number[] = [];
    let above = new Map<number, number>();
    for (let j = 0; j < h; j++) {
      const row = new Map<number, number>();
      let i = 0;
      while (i < w) {
        const f = grid[j * w + i];
        if (f === NONE || f === skip) {
          i++;
          continue;
        }
        const i0 = i;
        while (i < w && grid[j * w + i] === f) i++;
        const key = (i0 * (w + 1) + i) * SLOTS + f;
        let r = above.get(key);
        if (r === undefined) {
          r = rf.length;
          rx0.push(i0);
          rx1.push(i);
          ry0.push(j);
          rf.push(f);
          ry1.push(j + 1);
        } else {
          ry1[r] = j + 1;
        }
        row.set(key, r);
      }
      above = row;
    }
    const next = new Map<number, number>();
    const stacked = k === this.lastLayer + 1;
    for (let r = 0; r < rf.length; r++) {
      const key = (((rx0[r] * (w + 1) + rx1[r]) * (h + 1) + ry0[r]) * (h + 1) + ry1[r]) * SLOTS + rf[r];
      const list = this.bySlot[rf[r]];
      let at = stacked ? this.open.get(key) : undefined;
      if (at === undefined) {
        at = list.length;
        list.push(rx0[r], rx1[r], ry0[r], ry1[r], zLow, zHigh);
      } else {
        list[at + 5] = zHigh;
      }
      next.set(key, at);
    }
    this.open = next;
    this.lastLayer = k;
  }
}

// onLayer gets the same array every time
export function voxelize(
  input: PrintableInput,
  onLayer?: (k: number, grid: Uint8Array, zLow: number, zHigh: number) => void,
  onProgress?: (fraction: number) => void,
): PrintStats {
  const { positions: pos, size, bins, base, texelToBin } = input;
  const step = input.layerStep;
  const tris = pos.length / 9;
  const firstMm = firstLayer(input.nozzle);
  const { cell, w, h, ox, oy } = gridOf(size, input.nozzle);
  const n = layerCount(size[2], step, firstMm);
  const flatLimit = flatCos(step, input.nozzle);
  const lookup = texelLookup(pos, size, input, input.texWidth, input.texHeight);
  const binAt = (tri: number, x: number, y: number, z: number) => {
    const b = texelToBin[lookup(tri, x, y, z)];
    return b < bins.length ? b : 0;
  };

  const cells = w * h;
  const perLayer = new Uint32Array(n + 1);
  const nx = new Float32Array(tris);
  const ny = new Float32Array(tris);
  const first = new Int32Array(tris);
  const last = new Int32Array(tris);
  for (let t = 0; t < tris; t++) {
    const p = t * 9;
    const az = pos[p + 2], bz = pos[p + 5], cz = pos[p + 8];
    nx[t] = (pos[p + 4] - pos[p + 1]) * (cz - az) - (bz - az) * (pos[p + 7] - pos[p + 1]);
    ny[t] = (bz - az) * (pos[p + 6] - pos[p]) - (pos[p + 3] - pos[p]) * (cz - az);
    const zmin = Math.min(az, bz, cz);
    const zmax = Math.max(az, bz, cz);
    // cut by layer k when zmin <= mid < zmax
    let k0 = Math.max(0, layerAbove(zmin, step, firstMm) - 1);
    while (k0 < n && layerMid(k0, step, firstMm) < zmin) k0++;
    const k1 = Math.min(n - 1, layerBelow(zmax, step, firstMm));
    first[t] = k0;
    last[t] = k1;
    for (let k = k0; k <= k1; k++) perLayer[k]++;
  }
  const triStart = new Uint32Array(n + 1);
  for (let k = 0; k < n; k++) triStart[k + 1] = triStart[k] + perLayer[k];
  const triOf = new Uint32Array(triStart[n]);
  const fill = new Uint32Array(n);
  for (let t = 0; t < tris; t++) {
    for (let k = first[t]; k <= last[t]; k++) triOf[triStart[k] + fill[k]++] = t;
  }

  const inside = new Uint8Array(cells);
  const rows: number[][] = Array.from({ length: h }, () => []);
  const ids: number[] = [];
  const seg: number[] = [];
  const segTri: number[] = [];
  // rows with plastic on the outer side minus rows with air
  const buried: number[] = [];
  let openRows = 0;
  const slice = (k: number, count: boolean) => {
    const z = layerMid(k, step, firstMm);
    inside.fill(0);
    for (const r of rows) r.length = 0;
    seg.length = 0;
    segTri.length = 0;
    buried.length = 0;
    for (let s = triStart[k]; s < triStart[k + 1]; s++) {
      const t = triOf[s];
      const p = t * 9;
      let sx0 = 0, sy0 = 0, sx1 = 0, sy1 = 0, got = 0;
      for (let e = 0; e < 3; e++) {
        const a = p + e * 3;
        const b = p + ((e + 1) % 3) * 3;
        const za = pos[a + 2];
        const zb = pos[b + 2];
        if (za > z === zb > z) continue;
        const f = (z - za) / (zb - za);
        const x = pos[a] + f * (pos[b] - pos[a]);
        const y = pos[a + 1] + f * (pos[b + 1] - pos[a + 1]);
        if (got === 0) {
          sx0 = x;
          sy0 = y;
        } else {
          sx1 = x;
          sy1 = y;
        }
        got++;
      }
      if (got !== 2) continue;
      const id = segTri.length & SEG_MASK;
      seg.push(sx0, sy0, sx1, sy1);
      segTri.push(t);
      buried.push(0);

      if (sy0 !== sy1) {
        const lo = Math.min(sy0, sy1);
        const hi = Math.max(sy0, sy1);
        const ja = Math.max(0, Math.ceil((lo - oy) / cell - 0.5));
        const jb = Math.min(h - 1, Math.ceil((hi - oy) / cell - 0.5) - 1);
        for (let j = ja; j <= jb; j++) {
          const y = oy + (j + 0.5) * cell;
          const x = sx0 + ((y - sy0) / (sy1 - sy0)) * (sx1 - sx0);
          const q = Math.round(((x - ox) / cell) * 4096);
          rows[j].push((q * 2 + (nx[t] < 0 ? 1 : 0)) * SEG_SPAN + id);
        }
      }
    }
    for (let j = 0; j < h; j++) {
      const row = rows[j];
      if (row.length === 0) continue;
      row.sort((a, b) => a - b);
      let wind = 0;
      for (let r = 0; r < row.length; r++) {
        const id = row[r] % SEG_SPAN;
        row[r] = (row[r] - id) / SEG_SPAN;
        ids[r] = id;
        wind += row[r] & 1 ? 1 : -1;
      }
      const evenOdd = wind !== 0;
      if (evenOdd && count) openRows++;
      wind = 0;
      for (let r = 0; r < row.length; r++) {
        const enters = (row[r] & 1) === 1;
        const before = wind;
        wind = evenOdd ? wind ^ 1 : wind + (enters ? 1 : -1);
        if (!evenOdd) buried[ids[r]] += (enters ? before : wind) > 0 ? 1 : -1;
        if (wind <= 0 || r + 1 === row.length) continue;
        const xa = Math.floor(row[r] / 2) / 4096;
        const xb = Math.floor(row[r + 1] / 2) / 4096;
        const ia = Math.max(0, Math.ceil(xa - 0.5));
        const ib = Math.min(w - 1, Math.ceil(xb - 0.5) - 1);
        for (let i = ia; i <= ib; i++) inside[j * w + i] = 1;
      }
    }
  };

  const stride = (cells + 7) >> 3;
  const solid = new Uint8Array(stride * n);
  for (let k = 0; k < n; k++) {
    slice(k, true);
    const o = k * stride;
    for (let c = 0; c < cells; c++) if (inside[c]) solid[o + (c >> 3)] |= 1 << (c & 7);
    if (k % 16 === 0) onProgress?.((k / n) * 0.3);
  }
  const filled = (k: number, c: number) => k >= 0 && k < n && (solid[k * stride + (c >> 3)] & (1 << (c & 7))) !== 0;

  const crossCell: number[] = [];
  const crossLayer: number[] = [];
  const crossBin: number[] = [];
  const crossFlat: number[] = [];
  const shellLayers = Math.ceil(SHELL_MM / step);
  const evCount = new Uint32Array(n + 1);
  const plateauUp = new Uint32Array(n);
  const plateauDown = new Uint32Array(n);
  for (let t = 0; t < tris; t++) {
    const p = t * 9;
    const ax = pos[p], ay = pos[p + 1], az = pos[p + 2];
    const bx = pos[p + 3], by = pos[p + 4], bz = pos[p + 5];
    const cx = pos[p + 6], cy = pos[p + 7], cz = pos[p + 8];
    const nzz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx[t], ny[t], nzz);
    if (len === 0 || Math.abs(nzz) < SLOPE_COS * len) continue;
    const level = Math.abs(nzz) >= flatLimit * len;
    const up = nzz > 0;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - ox) / cell - 0.5));
    const i1 = Math.min(w - 1, Math.floor((Math.max(ax, bx, cx) - ox) / cell - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - oy) / cell - 0.5));
    const j1 = Math.min(h - 1, Math.floor((Math.max(ay, by, cy) - oy) / cell - 0.5));
    for (let j = j0; j <= j1; j++) {
      const y = oy + (j + 0.5) * cell;
      for (let i = i0; i <= i1; i++) {
        const x = ox + (i + 0.5) * cell;
        const w1 = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / nzz;
        const w2 = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / nzz;
        if (w1 < -1e-9 || w2 < -1e-9 || w1 + w2 > 1 + 1e-9) continue;
        const z = az + w1 * (bz - az) + w2 * (cz - az);
        const ks = up ? Math.min(n - 1, layerBelow(z, step, firstMm)) : layerAbove(z, step, firstMm);
        if (ks < 0 || ks >= n) continue;
        if (filled(up ? ks + 1 : ks - 1, j * w + i)) continue;
        crossCell.push(j * w + i);
        crossLayer.push(up ? ks : -ks - 1);
        crossBin.push(binAt(t, x, y, z));
        crossFlat.push(level ? 1 : 0);
        if (!level) continue;
        if (up) plateauUp[ks]++;
        else plateauDown[ks]++;
      }
    }
  }
  const plateau = Math.max(MIN_FLAT_MM2, FLAT_SHARE * size[0] * size[1]) / (cell * cell);
  const flatZ: number[] = [];
  for (let k = 0; k < n; k++) {
    if (plateauUp[k] >= plateau) flatZ.push(Math.min(size[2], layerTop(k, step, firstMm)));
    if (plateauDown[k] >= plateau) flatZ.push(k === 0 ? 0 : layerTop(k - 1, step, firstMm));
  }
  const isFace = (c: number) =>
    crossFlat[c] === 1 && (crossLayer[c] >= 0 ? plateauUp[crossLayer[c]] : plateauDown[-crossLayer[c] - 1]) >= plateau;
  for (let c = 0; c < crossCell.length; c++) {
    const up = crossLayer[c] >= 0;
    const ks = up ? crossLayer[c] : -crossLayer[c] - 1;
    const depth = isFace(c) ? bins[crossBin[c]].flat.length : shellLayers;
    for (let d = 0; d < depth; d++) {
      const k = up ? ks - d : ks + d;
      if (k >= 0 && k < n) evCount[k]++;
    }
  }
  const evStart = new Uint32Array(n + 1);
  for (let k = 0; k < n; k++) evStart[k + 1] = evStart[k] + evCount[k];
  const evCell = new Uint32Array(evStart[n]);
  const evSlot = new Uint8Array(evStart[n]);
  const evDepth = new Uint8Array(evStart[n]);
  fill.fill(0);
  for (let c = 0; c < crossCell.length; c++) {
    const up = crossLayer[c] >= 0;
    const ks = up ? crossLayer[c] : -crossLayer[c] - 1;
    const face = isFace(c);
    const { flat, wall } = bins[crossBin[c]];
    const deep = face ? flat.length : shellLayers;
    for (let d = 0; d < deep; d++) {
      const k = up ? ks - d : ks + d;
      if (k < 0 || k >= n) continue;
      const e = evStart[k] + fill[k]++;
      evCell[e] = crossCell[c];
      evSlot[e] = face ? flat[d] : wall[k % wall.length];
      evDepth[e] = face ? Math.min(SHELL_DEPTH - 1, d) : SHELL_DEPTH + d;
    }
  }

  const grid = new Uint8Array(cells);
  const depth = new Uint8Array(cells);
  const dist = new Float32Array(cells);
  const nearTri = new Uint32Array(cells);
  const nearX = new Float32Array(cells);
  const nearY = new Float32Array(cells);
  const reach = Math.fround(SHELL_MM * SHELL_MM);
  const margin = (1.5 * cell) ** 2;
  const edge = FACE_EDGE_MM * FACE_EDGE_MM;
  const speck = Math.max(2, Math.round(SPECK_MM2 / (cell * cell)));
  const layerMasks = new Uint8Array(n);
  const layerCells = new Uint32Array(n);
  const count = new Uint32Array(SLOTS);
  const swapped: number[] = [];
  let solidCells = 0;

  for (let k = 0; k < n; k++) {
    const z = layerMid(k, step, firstMm);
    const zLow = k === 0 ? 0 : layerTop(k - 1, step, firstMm);
    const zHigh = layerTop(k, step, firstMm);
    grid.fill(NONE);
    depth.fill(255);
    dist.fill(reach);
    slice(k, false);

    for (let e = evStart[k]; e < evStart[k + 1]; e++) {
      const c = evCell[e];
      if (evDepth[e] < depth[c]) {
        depth[c] = evDepth[e];
        grid[c] = evSlot[e];
      }
    }

    for (let s = 0; s < segTri.length; s++) {
      const t = segTri[s];
      const sx0 = seg[s * 4], sy0 = seg[s * 4 + 1], sx1 = seg[s * 4 + 2], sy1 = seg[s * 4 + 3];
      const dx = sx1 - sx0;
      const dy = sy1 - sy0;
      const len2 = dx * dx + dy * dy;
      if (buried[s] > 0) continue;
      if (buried[s] === 0 && ny[t] !== 0) {
        const y = (sy0 + sy1) / 2;
        const j = ny[t] > 0 ? Math.floor((y - oy) / cell + 0.5) : Math.ceil((y - oy) / cell - 0.5) - 1;
        if (j >= 0 && j < h) {
          const q = (((sx0 + sx1) / 2 - ox) / cell) * 4096;
          let wind = 0;
          for (const v of rows[j]) {
            if (Math.floor(v / 2) > q) break;
            wind += v & 1 ? 1 : -1;
          }
          if (wind > 0) continue;
        }
      }

      const i0 = Math.max(0, Math.ceil((Math.min(sx0, sx1) - SHELL_MM - ox) / cell - 0.5));
      const i1 = Math.min(w - 1, Math.floor((Math.max(sx0, sx1) + SHELL_MM - ox) / cell - 0.5));
      const j0 = Math.max(0, Math.ceil((Math.min(sy0, sy1) - SHELL_MM - oy) / cell - 0.5));
      const j1 = Math.min(h - 1, Math.floor((Math.max(sy0, sy1) + SHELL_MM - oy) / cell - 0.5));
      for (let j = j0; j <= j1; j++) {
        const y = oy + (j + 0.5) * cell;
        for (let i = i0; i <= i1; i++) {
          const x = ox + (i + 0.5) * cell;
          let f = len2 > 0 ? ((x - sx0) * dx + (y - sy0) * dy) / len2 : 0;
          f = f < 0 ? 0 : f > 1 ? 1 : f;
          const qx = sx0 + f * dx;
          const qy = sy0 + f * dy;
          const d = (x - qx) * (x - qx) + (y - qy) * (y - qy);
          const c = j * w + i;
          if (d < dist[c]) {
            dist[c] = d;
            nearTri[c] = t;
            nearX[c] = qx;
            nearY[c] = qy;
          }
        }
      }
    }

    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const c = j * w + i;
        if (inside[c] || depth[c] !== 255) continue;
        let from = -1;
        if (i > 0 && depth[c - 1] === 0) from = c - 1;
        else if (i < w - 1 && depth[c + 1] === 0) from = c + 1;
        else if (j > 0 && depth[c - w] === 0) from = c - w;
        else if (j < h - 1 && depth[c + w] === 0) from = c + w;
        if (from < 0) continue;
        grid[c] = grid[from];
        depth[c] = COPIED;
      }
    }

    count.fill(0);
    let hollow = 0;
    for (let c = 0; c < cells; c++) {
      const walled = grid[c] === NONE || (depth[c] > 0 && depth[c] < SHELL_DEPTH && dist[c] < edge);
      if (walled && dist[c] < reach && (inside[c] || dist[c] < margin)) {
        const cycle = bins[binAt(nearTri[c], nearX[c], nearY[c], z)].wall;
        grid[c] = cycle[k % cycle.length];
      }
      if (!inside[c]) continue;
      if (grid[c] === NONE) hollow++;
      else count[grid[c]]++;
    }

    let main = base;
    for (let f = 0; f < SLOTS; f++) if (count[f] > count[main]) main = f;
    let specks = 0;
    for (let f = 0; f < SLOTS; f++) if (f !== main && count[f] > 0 && count[f] < speck) specks |= 1 << f;
    if (specks) {
      const stays = (c: number) => grid[c] !== NONE && !(specks & (1 << grid[c]));
      for (let c = 0; c < cells; c++) {
        if (grid[c] === NONE || !(specks & (1 << grid[c]))) continue;
        const i = c % w;
        const j = (c - i) / w;
        let to = main;
        search: for (let r = 1; r <= 3; r++) {
          for (let dj = -r; dj <= r; dj++) {
            for (let di = -r; di <= r; di++) {
              if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
              const x = i + di;
              const y = j + dj;
              if (x < 0 || y < 0 || x >= w || y >= h || !stays(y * w + x)) continue;
              to = grid[y * w + x];
              break search;
            }
          }
        }
        if (inside[c]) {
          count[grid[c]]--;
          count[to]++;
        }
        swapped.push(c, to);
      }
      for (let q = 0; q < swapped.length; q += 2) grid[swapped[q]] = swapped[q + 1];
      swapped.length = 0;
    }

    const filler = count[base] > 0 ? base : main;
    if (filler !== base) {
      for (let c = 0; c < cells; c++) if (grid[c] === NONE) grid[c] = filler;
    }
    let mask = 0;
    for (let f = 0; f < SLOTS; f++) {
      if (count[f] > 0) mask |= 1 << f;
    }
    if (hollow > 0) mask |= 1 << filler;
    layerMasks[k] = mask;
    layerCells[k] = hollow + count.reduce((a, b) => a + b, 0);
    solidCells += layerCells[k] - hollow;
    onLayer?.(k, grid, zLow, zHigh);
    if (k % 16 === 0) onProgress?.(0.3 + (k / n) * 0.7);
  }

  return {
    layers: n,
    layerMasks,
    layerCells,
    solidCells,
    toolChanges: countToolChanges(layerMasks),
    flatZ,
    openRows,
    cellMm: cell,
  };
}

function boxPart(slot: number, list: number[], cell: number, ox: number, oy: number): PackagePart {
  const boxes = list.length / 6;
  return {
    name: `Color_${slot + 1}`,
    label: `Color ${slot + 1}`,
    extruder: slot + 1,
    subtype: 'modifier_part',
    vertices: (write) => {
      for (let b = 0; b < boxes; b++) {
        const o = b * 6;
        const x0 = fmt(ox + list[o] * cell);
        const x1 = fmt(ox + list[o + 1] * cell);
        const y0 = fmt(oy + list[o + 2] * cell);
        const y1 = fmt(oy + list[o + 3] * cell);
        for (const z of [fmt(list[o + 4]), fmt(list[o + 5])]) {
          write(
            `<vertex x="${x0}" y="${y0}" z="${z}"/><vertex x="${x1}" y="${y0}" z="${z}"/>` +
              `<vertex x="${x1}" y="${y1}" z="${z}"/><vertex x="${x0}" y="${y1}" z="${z}"/>`,
          );
        }
      }
    },
    triangles: (write) => {
      for (let b = 0; b < boxes; b++) {
        const o = b * 8;
        for (const [p, q, r] of BOX_FACES) {
          write(`<triangle v1="${o + p}" v2="${o + q}" v3="${o + r}"/>`);
        }
      }
    },
  };
}

const BOX_FACES = [
  [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
  [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
];

function bodyPart(positions: Float32Array, extruder: number): PackagePart {
  const { vertices: v, indices: t } = weld(positions);
  return {
    name: 'Model',
    label: 'Model',
    extruder,
    vertices: (write) => {
      for (let i = 0; i < v.length; i += 3) {
        write(`<vertex x="${fmt(v[i])}" y="${fmt(v[i + 1])}" z="${fmt(v[i + 2])}"/>`);
      }
    },
    triangles: (write) => {
      for (let i = 0; i < t.length; i += 3) {
        if (t[i] === t[i + 1] || t[i + 1] === t[i + 2] || t[i] === t[i + 2]) continue;
        write(`<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>`);
      }
    },
  };
}

export function meshBoxes(input: PrintableInput, onProgress?: (fraction: number) => void) {
  const { w, h } = gridOf(input.size, input.nozzle);
  const boxes = new Boxes(w, h);
  const stats = voxelize(input, (k, grid, zLow, zHigh) => boxes.addLayer(k, grid, input.base, zLow, zHigh), onProgress);
  return { boxes, stats };
}

const MINUTES_PER_LAYER = 0.155;
const MINUTES_PER_SOLID_MM2 = 0.00066;

export function meshPrintPlan(
  stats: Pick<PrintStats, 'layerMasks' | 'toolChanges' | 'layers' | 'solidCells' | 'cellMm'>,
  slots: (string | null)[],
  layerHeight: number,
  maxHeight: number,
  nozzle = DEFAULT_NOZZLE,
): PrintPlan {
  const used = stats.layerMasks.reduce((a, b) => a | b, 0);
  const loaded = slots.flatMap((filamentId, i) => (filamentId ? [{ filamentId, extruder: i + 1 }] : []));
  return {
    extruders: loaded
      .filter((s) => used & (1 << (s.extruder - 1)))
      .map((s) => ({ ...s, inAms: true, roles: ['color'] })),
    extruderOf: Object.fromEntries(loaded.map((s) => [s.filamentId, s.extruder])),
    capFilamentId: null,
    issues: [],
    nozzle,
    layerHeight,
    firstLayerHeight: firstLayer(nozzle),
    sparseInfillPercent: 15,
    toolChanges: stats.toolChanges,
    purgeGrams: stats.toolChanges * PURGE_GRAMS_PER_CHANGE,
    purgeMinutes: stats.toolChanges * paceOf(nozzle).purge,
    minutes: Math.round(
      paceOf(nozzle).meshSwap * stats.toolChanges +
        MINUTES_PER_LAYER * stats.layers +
        (MINUTES_PER_SOLID_MM2 * stats.solidCells * stats.cellMm ** 2 * lineWidth()) / lineWidth(nozzle),
    ),
    maxHeight,
  };
}

export interface Mesh3mfOptions {
  title: string;
  slots: (string | null)[];
  filaments: Filament[];
  printer?: Printer | null;
  material?: Material;
  thumbnailPng?: Uint8Array;
}

export function buildMesh3mf(
  input: PrintableInput,
  opts: Mesh3mfOptions,
  onProgress?: (fraction: number) => void,
): { bytes: Uint8Array; stats: PrintStats; boxes: number } {
  const { cell, ox, oy } = gridOf(input.size, input.nozzle);
  const { boxes, stats } = meshBoxes(input, (f) => onProgress?.(f * 0.6));
  const parts: PackagePart[] = [bodyPart(input.positions, input.base + 1)];
  let total = 0;
  boxes.bySlot.forEach((list, slot) => {
    if (list.length === 0) return;
    total += list.length / 6;
    parts.push(boxPart(slot, list, cell, ox, oy));
  });
  const solid = String(Math.max(Math.ceil(SHELL_MM / input.layerStep), ...input.bins.map((b) => b.flat.length)));
  const objectSettings = {
    wall_loops: String(Math.ceil(SHELL_MM / lineWidth(input.nozzle))),
    top_shell_layers: solid,
    bottom_shell_layers: solid,
    top_shell_thickness: '0',
    bottom_shell_thickness: '0',
  };
  onProgress?.(0.7);
  const [sx, sy, sz] = input.size;
  const plan = meshPrintPlan(stats, opts.slots, input.layerStep, sz, input.nozzle);
  const project = opts.printer && {
    printer: opts.printer,
    material: opts.material,
    filaments: slotFilaments(opts.slots, new Map(opts.filaments.map((f) => [f.id, f]))),
    footprint: { x0: -sx / 2, x1: sx / 2, y0: -sy / 2, y1: sy / 2 },
  };
  const bytes = writeBambu3mf(opts.title, parts, plan, { thumbnailPng: opts.thumbnailPng, objectSettings, project });
  onProgress?.(1);
  return { bytes, stats, boxes: total };
}
