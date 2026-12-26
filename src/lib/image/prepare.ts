import { EDGE_SHIFT_UNIT, NO_EDGE_SHIFT, type EdgeShift, type PaletteBin, type QuantizedImage, type SourceImage } from './contract';
import { gridSize, minRegionCells } from './gridSize';
import { quantizeImage, rgb255ToLab } from './quantize';
import { markShadows } from './shadows';
import { deltaE2000 } from '../color/deltaE';
import { labToRgb, rgbToHex, rgbToLab, type LAB, type RGB } from '../color/conversion';

export { MAX_GRID_CELLS, gridSize, minRegionCells } from './gridSize';
export const MERGE_DELTA_E = 2.5;
const PALETTE_MAX_PIXELS = 250_000;

const EMPTY = 0xffff;

export interface GridOptions {
  physicalWidth: number;
  physicalHeight: number;
  // mm, the finest line
  pitch: number;
  minRegionMm2: number;
}

// 2k first, then down to k, or a logo's small accent colour loses its bin
export function buildPalette(source: SourceImage, paletteSize: number): PaletteBin[] {
  const k = Math.max(2, Math.min(64, Math.round(paletteSize)));
  const f = Math.max(1, Math.ceil(Math.sqrt((source.width * source.height) / PALETTE_MAX_PIXELS)));
  const w = Math.ceil(source.width / f);
  const h = Math.ceil(source.height / f);
  const sample = new Uint8ClampedArray(w * h * 4);
  const { rgba, width: sw, height: sh } = source;
  for (let by = 0; by < h; by++) {
    const y1 = Math.min(sh, (by + 1) * f);
    for (let bx = 0; bx < w; bx++) {
      const x1 = Math.min(sw, (bx + 1) * f);
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let y = by * f; y < y1; y++) {
        for (let x = bx * f; x < x1; x++) {
          const i = (y * sw + x) * 4;
          const al = rgba[i + 3];
          r += rgba[i] * al;
          g += rgba[i + 1] * al;
          b += rgba[i + 2] * al;
          a += al;
          n++;
        }
      }
      if (a * 2 < n * 255) continue;
      const o = (by * w + bx) * 4;
      sample[o] = r / a;
      sample[o + 1] = g / a;
      sample[o + 2] = b / a;
      sample[o + 3] = 255;
    }
  }
  const bins = quantizeImage(sample, w, h, { paletteSize: Math.min(64, 2 * k) }).bins;
  return reduceWard(bins, k);
}

function reduceWard(bins: PaletteBin[], k: number): PaletteBin[] {
  const cs = bins.map((b) => ({ color: b.color, hex: b.hex, lab: rgbToLab(b.color), w: b.pixelCount }));
  while (cs.length > k) {
    let bi = 0;
    let bj = 1;
    let best = Infinity;
    for (let i = 0; i < cs.length; i++) {
      for (let j = i + 1; j < cs.length; j++) {
        const a = cs[i].lab;
        const b = cs[j].lab;
        const d2 = (a.l - b.l) ** 2 + (a.a - b.a) ** 2 + (a.b - b.b) ** 2;
        const cost = ((cs[i].w * cs[j].w) / Math.max(1, cs[i].w + cs[j].w)) * d2;
        if (cost < best) {
          best = cost;
          bi = i;
          bj = j;
        }
      }
    }
    const a = cs[bi];
    const b = cs[bj];
    const w = Math.max(1, a.w + b.w);
    const color = labToRgb({
      l: (a.lab.l * a.w + b.lab.l * b.w) / w,
      a: (a.lab.a * a.w + b.lab.a * b.w) / w,
      b: (a.lab.b * a.w + b.lab.b * b.w) / w,
    });
    cs[bi] = { color, hex: rgbToHex(color), lab: rgbToLab(color), w: a.w + b.w };
    cs.splice(bj, 1);
  }
  const order = cs.map((_, i) => i).sort((i, j) => cs[j].w - cs[i].w || i - j);
  const total = cs.reduce((s, c) => s + c.w, 0);
  return order.map((i, rank) => ({
    id: `bin_${rank}`,
    color: cs[i].color,
    hex: cs[i].hex,
    weight: total > 0 ? cs[i].w / total : 0,
    pixelCount: cs[i].w,
  }));
}

export function prepareGrid(
  source: SourceImage,
  palette: PaletteBin[],
  opts: GridOptions,
): QuantizedImage {
  const { width, height, cellMm } = gridSize(opts.physicalWidth, opts.physicalHeight, opts.pitch);
  const n = width * height;
  const grid = resampleArea(source, width, height);
  const colors = mergeNearDuplicates(palette);
  const k = colors.length;

  const centroids = new Float32Array(k * 3);
  colors.forEach((c, i) => rgb255ToLab(c.color.r * 255, c.color.g * 255, c.color.b * 255, centroids, i * 3));
  const labels = new Uint16Array(n);
  const lab = new Float32Array(3);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (grid[i + 3] < 128 || k === 0) {
      labels[p] = EMPTY;
      continue;
    }
    rgb255ToLab(grid[i], grid[i + 1], grid[i + 2], lab, 0);
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < k; c++) {
      const dl = lab[0] - centroids[c * 3];
      const da = lab[1] - centroids[c * 3 + 1];
      const db = lab[2] - centroids[c * 3 + 2];
      const d = dl * dl + da * da + db * db;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    labels[p] = best;
  }

  const dist = new Float64Array(k * k);
  const rgb = new Float64Array(k * 3);
  for (let a = 0; a < k; a++) {
    rgb[a * 3] = colors[a].color.r * 255;
    rgb[a * 3 + 1] = colors[a].color.g * 255;
    rgb[a * 3 + 2] = colors[a].color.b * 255;
    for (let b = a + 1; b < k; b++) {
      dist[a * k + b] = dist[b * k + a] = deltaE2000(colors[a].lab, colors[b].lab);
    }
  }
  splitBlends(labels, grid, width, height, rgb);
  dissolveStrips(labels, grid, width, height, rgb);
  cleanRegions(labels, grid, source, width, height, minRegionCells(opts.minRegionMm2, cellMm), dist, rgb);

  const edgeShift = edgeShifts(labels, grid, width, height, rgb);

  const shadows = markShadows(labels, width, colors.map((c) => c.lab));
  const counts = new Uint32Array(k + shadows.length);
  let opaque = 0;
  for (let p = 0; p < n; p++) {
    if (labels[p] === EMPTY) continue;
    counts[labels[p]]++;
    opaque++;
  }
  const remap = new Int32Array(counts.length).fill(-1);
  const bins: PaletteBin[] = [];
  const add = ({ color, hex }: GridColor, c: number) => {
    if (counts[c] === 0) return;
    remap[c] = bins.length;
    bins.push({ id: `bin_${bins.length}`, color, hex, weight: counts[c] / opaque, pixelCount: counts[c] });
  };
  colors.forEach((color, c) => {
    add(color, c);
    shadows.forEach((s, i) => s.from === c && add(color, k + i));
  });
  shadows.forEach((s, i) => (bins[remap[k + i]].host = `bin_${remap[s.host]}`));
  const pixelToBin = new Uint16Array(n);
  const alphaMask = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (labels[p] === EMPTY) continue;
    pixelToBin[p] = remap[labels[p]];
    alphaMask[p] = 1;
  }
  return { width, height, bins, pixelToBin, originalRgba: grid, alphaMask, cellMm, edgeShift };
}

// For a straight edge through two neighbours, their shares of the other side add up
// to where it crosses. Read in sRGB because that is what the cells average
function edgeShifts(
  labels: Uint16Array,
  grid: Uint8ClampedArray,
  width: number,
  height: number,
  rgb: Float64Array,
): EdgeShift {
  const out = new Int8Array(width * height * 2).fill(NO_EDGE_SHIFT);
  const share = (c: number, a: number, b: number): number => {
    if (b === EMPTY) return 1 - grid[c * 4 + 3] / 255;
    if (a === EMPTY) return grid[c * 4 + 3] / 255;
    const dr = rgb[b * 3] - rgb[a * 3], dg = rgb[b * 3 + 1] - rgb[a * 3 + 1], db = rgb[b * 3 + 2] - rgb[a * 3 + 2];
    const t =
      ((grid[c * 4] - rgb[a * 3]) * dr + (grid[c * 4 + 1] - rgb[a * 3 + 1]) * dg + (grid[c * 4 + 2] - rgb[a * 3 + 2]) * db) /
      (dr * dr + dg * dg + db * db);
    return Math.max(0, Math.min(1, t));
  };
  const shift = (before: number, p: number, q: number, after: number): number => {
    const a = labels[p];
    const b = labels[q];
    if (a === b) return NO_EDGE_SHIFT;
    const tp = share(p, a, b);
    const tq = share(q, a, b);
    if (!(tp < 0.5 && tq > 0.5) || tq - tp < 0.2) return NO_EDGE_SHIFT;
    const more =
      (after >= 0 && labels[after] === b ? 1 - share(after, a, b) : 0) -
      (before >= 0 && labels[before] === a ? share(before, a, b) : 0);
    return Math.round(Math.max(-0.49, Math.min(0.49, 1 - tp - tq + more)) * EDGE_SHIFT_UNIT);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (x + 1 < width) out[p * 2] = shift(x > 0 ? p - 1 : -1, p, p + 1, x + 2 < width ? p + 2 : -1);
      if (y + 1 < height) out[p * 2 + 1] = shift(y > 0 ? p - width : -1, p, p + width, y + 2 < height ? p + 2 * width : -1);
    }
  }
  return out;
}

export function resampleArea(source: SourceImage, width: number, height: number): Uint8ClampedArray {
  const { rgba, width: sw, height: sh } = source;
  const xs = axisWeights(sw, width);
  const ys = axisWeights(sh, height);

  const rows = new Float32Array(sh * width * 4);
  for (let y = 0; y < sh; y++) {
    const src = y * sw * 4;
    const dst = y * width * 4;
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = xs.offset[x]; j < xs.offset[x + 1]; j++) {
        const i = src + xs.index[j] * 4;
        const wa = xs.weight[j] * rgba[i + 3];
        r += wa * rgba[i];
        g += wa * rgba[i + 1];
        b += wa * rgba[i + 2];
        a += wa;
      }
      const o = dst + x * 4;
      rows[o] = r;
      rows[o + 1] = g;
      rows[o + 2] = b;
      rows[o + 3] = a;
    }
  }

  const out = new Uint8ClampedArray(width * height * 4);
  const acc = new Float64Array(width * 4);
  for (let y = 0; y < height; y++) {
    acc.fill(0);
    for (let j = ys.offset[y]; j < ys.offset[y + 1]; j++) {
      const row = ys.index[j] * width * 4;
      const wy = ys.weight[j];
      for (let i = 0; i < width * 4; i++) acc[i] += wy * rows[row + i];
    }
    const o = y * width * 4;
    for (let x = 0; x < width; x++) {
      const a = acc[x * 4 + 3];
      if (a > 0) {
        out[o + x * 4] = acc[x * 4] / a;
        out[o + x * 4 + 1] = acc[x * 4 + 1] / a;
        out[o + x * 4 + 2] = acc[x * 4 + 2] / a;
      }
      out[o + x * 4 + 3] = a;
    }
  }
  return out;
}

function axisWeights(src: number, dst: number) {
  const scale = src / dst;
  const offset = new Int32Array(dst + 1);
  const index: number[] = [];
  const weight: number[] = [];
  for (let o = 0; o < dst; o++) {
    const a = o * scale;
    const b = (o + 1) * scale;
    const end = Math.min(src, Math.ceil(b));
    for (let i = Math.floor(a); i < end; i++) {
      const w = (Math.min(b, i + 1) - Math.max(a, i)) / scale;
      if (w <= 1e-9) continue;
      index.push(i);
      weight.push(w);
    }
    offset[o + 1] = index.length;
  }
  return { offset, index: Int32Array.from(index), weight: Float64Array.from(weight) };
}

interface GridColor {
  color: RGB;
  hex: string;
  lab: LAB;
  weight: number;
}

function mergeNearDuplicates(palette: PaletteBin[]): GridColor[] {
  const n = palette.length;
  const colors: GridColor[] = palette.map((b) => ({
    color: b.color,
    hex: b.hex,
    lab: rgbToLab(b.color),
    weight: Math.max(1, b.pixelCount),
  }));
  const alive = new Array<boolean>(n).fill(true);
  const d = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) d[i * n + j] = deltaE2000(colors[i].lab, colors[j].lab);
  }
  for (;;) {
    let bi = -1;
    let bj = -1;
    let best = MERGE_DELTA_E;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      for (let j = i + 1; j < n; j++) {
        if (alive[j] && d[i * n + j] < best) {
          best = d[i * n + j];
          bi = i;
          bj = j;
        }
      }
    }
    if (bi < 0) break;
    const a = colors[bi];
    const b = colors[bj];
    const w = a.weight + b.weight;
    const color = labToRgb({
      l: (a.lab.l * a.weight + b.lab.l * b.weight) / w,
      a: (a.lab.a * a.weight + b.lab.a * b.weight) / w,
      b: (a.lab.b * a.weight + b.lab.b * b.weight) / w,
    });
    colors[bi] = { color, hex: rgbToHex(color), lab: rgbToLab(color), weight: w };
    alive[bj] = false;
    for (let m = 0; m < n; m++) {
      if (!alive[m] || m === bi) continue;
      const dm = deltaE2000(colors[bi].lab, colors[m].lab);
      if (m < bi) d[m * n + bi] = dm;
      else d[bi * n + m] = dm;
    }
  }
  return colors.filter((_, i) => alive[i]);
}

function looseCells(labels: Uint16Array, width: number, height: number): number[] {
  const solid = new Uint8Array(width * height);
  for (let y = 0; y < height - 1; y++) {
    for (let p = y * width, end = p + width - 1; p < end; p++) {
      const l = labels[p];
      if (labels[p + 1] === l && labels[p + width] === l && labels[p + width + 1] === l) {
        solid[p] = solid[p + 1] = solid[p + width] = solid[p + width + 1] = 1;
      }
    }
  }
  const out: number[] = [];
  for (let p = 0; p < solid.length; p++) if (!solid[p]) out.push(p);
  return out;
}

function splitBlends(
  labels: Uint16Array,
  grid: Uint8ClampedArray,
  width: number,
  height: number,
  rgb: Float64Array,
): void {
  if (width < 3 || height < 2) return;
  const around = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  const near: number[] = [];
  const moves: number[] = [];
  for (let round = 0; round < 2; round++) {
    moves.length = 0;
    for (const p of looseCells(labels, width, height)) {
      const own = labels[p];
      if (own === EMPTY) continue;
      const x = p % width;
      near.length = 0;
      for (const step of around) {
        const q = p + step;
        const qx = x + ((step + width + 1) % width) - 1;
        if (q < 0 || q >= labels.length || qx < 0 || qx >= width) continue;
        const l = labels[q];
        if (l !== own && l !== EMPTY && !near.includes(l)) near.push(l);
      }
      if (near.length < 2) continue;
      const r = grid[p * 4];
      const g = grid[p * 4 + 1];
      const b = grid[p * 4 + 2];
      let best = -1;
      let bestOff = Infinity;
      for (let i = 0; i < near.length; i++) {
        const a = near[i] * 3;
        for (let j = i + 1; j < near.length; j++) {
          const c = near[j] * 3;
          const dr = rgb[c] - rgb[a], dg = rgb[c + 1] - rgb[a + 1], db = rgb[c + 2] - rgb[a + 2];
          const len2 = dr * dr + dg * dg + db * db;
          if (len2 < 1) continue;
          const t = ((r - rgb[a]) * dr + (g - rgb[a + 1]) * dg + (b - rgb[a + 2]) * db) / len2;
          if (t < 0.1 || t > 0.9) continue;
          const off = Math.hypot(r - rgb[a] - t * dr, g - rgb[a + 1] - t * dg, b - rgb[a + 2] - t * db);
          // same band as betweenNeighbours
          if (off > 0.2 * Math.sqrt(len2) + 6 || off >= bestOff) continue;
          bestOff = off;
          best = t < 0.5 ? near[i] : near[j];
        }
      }
      if (best >= 0) moves.push(p, best);
    }
    if (moves.length === 0) return;
    for (let m = 0; m < moves.length; m += 2) labels[moves[m]] = moves[m + 1];
  }
}

// every cell has to lie in a 2x2 block of its own label
function dissolveStrips(
  labels: Uint16Array,
  grid: Uint8ClampedArray,
  width: number,
  height: number,
  rgb: Float64Array,
): void {
  if (width < 2 || height < 2) return;
  const n = width * height;
  const solid = new Uint8Array(n);
  const queued = new Int32Array(n).fill(-1);
  const picks = new Uint16Array(n);
  let wave: number[] = [];
  let stamp = 0;
  const fits = (p: number, l: number): boolean => {
    const x = p % width;
    const up = p >= width && labels[p - width] === l;
    const down = p + width < n && labels[p + width] === l;
    if (x > 0 && labels[p - 1] === l) {
      if (up && labels[p - width - 1] === l) return true;
      if (down && labels[p + width - 1] === l) return true;
    }
    if (x < width - 1 && labels[p + 1] === l) {
      if (up && labels[p - width + 1] === l) return true;
      if (down && labels[p + width + 1] === l) return true;
    }
    return false;
  };
  const pick = (p: number): number => {
    const own = labels[p];
    let best = -1;
    let bestD = Infinity;
    const offer = (q: number) => {
      const l = labels[q];
      if (!solid[q] || l === own) return;
      let d = fits(p, l) ? 0 : 1e9;
      if (l === EMPTY) d += 1e8;
      else {
        const dr = grid[p * 4] - rgb[l * 3];
        const dg = grid[p * 4 + 1] - rgb[l * 3 + 1];
        const db = grid[p * 4 + 2] - rgb[l * 3 + 2];
        d += dr * dr + dg * dg + db * db;
      }
      if (d < bestD || (d === bestD && l < best)) {
        best = l;
        bestD = d;
      }
    };
    const x = p % width;
    if (x > 0) offer(p - 1);
    if (x < width - 1) offer(p + 1);
    if (p >= width) offer(p - width);
    if (p + width < n) offer(p + width);
    return best;
  };
  for (let pass = 0; pass < 2; pass++) {
    solid.fill(0);
    for (let y = 0; y < height - 1; y++) {
      for (let p = y * width, end = p + width - 1; p < end; p++) {
        const l = labels[p];
        if (labels[p + 1] === l && labels[p + width] === l && labels[p + width + 1] === l) {
          solid[p] = solid[p + 1] = solid[p + width] = solid[p + width + 1] = 1;
        }
      }
    }
    wave.length = 0;
    for (let p = 0; p < n; p++) if (!solid[p]) wave.push(p);
    if (wave.length === 0 || wave.length === n) return;
    const loose = wave;
    while (wave.length > 0) {
      const moved: number[] = [];
      for (const p of wave) {
        const l = pick(p);
        if (l < 0) continue;
        picks[p] = l;
        moved.push(p);
      }
      if (moved.length === 0) break;
      for (const p of moved) {
        labels[p] = picks[p];
        solid[p] = 1;
      }
      stamp++;
      wave = [];
      for (const p of moved) {
        const x = p % width;
        for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
          if (q < 0 || q >= n || solid[q] || queued[q] === stamp) continue;
          queued[q] = stamp;
          wave.push(q);
        }
      }
    }
    for (let sweep = 0, moved = 1; sweep < 8 && moved > 0; sweep++) {
      moved = 0;
      for (const p of loose) {
        if (fits(p, labels[p])) continue;
        const l = pick(p);
        if (l < 0 || !fits(p, l)) continue;
        labels[p] = l;
        moved++;
      }
    }
  }
}

function cleanRegions(
  labels: Uint16Array,
  grid: Uint8ClampedArray,
  source: SourceImage,
  width: number,
  height: number,
  minCells: number,
  dist: Float64Array,
  rgb: Float64Array,
): void {
  const k = rgb.length / 3;
  const n = width * height;
  const comp = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  const size = new Int32Array(n);
  const bin = new Int32Array(n);
  let count = 0;
  for (let s = 0; s < n; s++) {
    if (comp[s] !== -1) continue;
    const label = labels[s];
    const id = count++;
    let sp = 0;
    let cells = 0;
    stack[sp++] = s;
    comp[s] = id;
    while (sp > 0) {
      const p = stack[--sp];
      cells++;
      const x = p % width;
      if (x > 0 && comp[p - 1] === -1 && labels[p - 1] === label) {
        comp[p - 1] = id;
        stack[sp++] = p - 1;
      }
      if (x < width - 1 && comp[p + 1] === -1 && labels[p + 1] === label) {
        comp[p + 1] = id;
        stack[sp++] = p + 1;
      }
      if (p >= width && comp[p - width] === -1 && labels[p - width] === label) {
        comp[p - width] = id;
        stack[sp++] = p - width;
      }
      if (p + width < n && comp[p + width] === -1 && labels[p + width] === label) {
        comp[p + width] = id;
        stack[sp++] = p + width;
      }
    }
    size[id] = cells;
    bin[id] = label;
  }
  if (count < 2) return;

  const head = new Int32Array(count).fill(-1);
  const tail = new Int32Array(count).fill(-1);
  const next = new Int32Array(n).fill(-1);
  for (let p = 0; p < n; p++) {
    const c = comp[p];
    if (head[c] === -1) head[c] = p;
    else next[tail[c]] = p;
    tail[c] = p;
  }
  const parent = new Int32Array(count);
  for (let c = 0; c < count; c++) parent[c] = c;
  const find = (c: number): number => {
    while (parent[c] !== c) {
      parent[c] = parent[parent[c]];
      c = parent[c];
    }
    return c;
  };
  const link = (a: number, b: number, label: number): number => {
    const root = size[a] >= size[b] ? a : b;
    const child = root === a ? b : a;
    parent[child] = root;
    size[root] += size[child];
    next[tail[root]] = head[child];
    tail[root] = tail[child];
    bin[root] = label;
    return root;
  };

  const seen = new Int32Array(count).fill(-1);
  const cands: number[] = [];
  let stamp = 0;
  const gather = (c: number) => {
    stamp++;
    cands.length = 0;
    const visit = (q: number) => {
      const r = find(comp[q]);
      if (r !== c && seen[r] !== stamp) {
        seen[r] = stamp;
        cands.push(r);
      }
    };
    for (let p = head[c]; p !== -1; p = next[p]) {
      const x = p % width;
      if (x > 0) visit(p - 1);
      if (x < width - 1) visit(p + 1);
      if (p >= width) visit(p - width);
      if (p + width < n) visit(p + width);
    }
  };
  const closest = (c: number): number => {
    const own = bin[c];
    let target = -1;
    let targetD = Infinity;
    for (const r of cands) {
      const d = own === EMPTY ? 0 : bin[r] === EMPTY ? Number.MAX_VALUE : dist[own * k + bin[r]];
      if (d < targetD || (d === targetD && (size[r] > size[target] || (size[r] === size[target] && r < target)))) {
        target = r;
        targetD = d;
      }
    }
    return target;
  };
  const absorb = (c: number, target: number): number => {
    const label = bin[target];
    let root = link(c, target, label);
    for (const r of cands) {
      if (r !== target && bin[r] === label && find(r) !== root) root = link(root, find(r), label);
    }
    return root;
  };

  const start = new Int32Array(minCells);
  for (let c = 0; c < count; c++) if (size[c] < minCells) start[size[c]]++;
  let small = 0;
  for (let s = 0; s < minCells; s++) {
    const t = start[s];
    start[s] = small;
    small += t;
  }
  const queue: number[] = new Array<number>(small);
  for (let c = 0; c < count; c++) if (size[c] < minCells) queue[start[size[c]]++] = c;
  for (let qi = 0; qi < queue.length; qi++) {
    const c = queue[qi];
    if (parent[c] !== c || size[c] >= minCells) continue;
    gather(c);
    if (cands.length === 0) continue;
    const root = absorb(c, closest(c));
    if (size[root] < minCells) queue.push(root);
  }

  const rootOf = new Int32Array(n);
  for (let p = 0; p < n; p++) rootOf[p] = find(comp[p]);
  const interior = new Int32Array(count);
  for (let p = 0; p < n; p++) {
    const r = rootOf[p];
    const x = p % width;
    let inside = true;
    for (let d = 1; d <= 2 && inside; d++) {
      inside =
        (x < d || rootOf[p - d] === r) &&
        (x + d >= width || rootOf[p + d] === r) &&
        (p < d * width || rootOf[p - d * width] === r) &&
        (p + d * width >= n || rootOf[p + d * width] === r);
    }
    if (inside) interior[r]++;
  }

  const { rgba, width: sw, height: sh } = source;
  const cols = cellStarts(sw, width);
  const rows = cellStarts(sh, height);
  const hist = new Uint32Array(25);
  // a drawn band is flat and 2+ source px thick, an edge blend is 1 px or a ramp
  const isDrawn = (c: number, a: number, b: number): boolean => {
    const dr = rgb[b] - rgb[a], dg = rgb[b + 1] - rgb[a + 1], db = rgb[b + 2] - rgb[a + 2];
    const len2 = dr * dr + dg * dg + db * db;
    const tol = Math.max(0.06, 3 / Math.sqrt(len2));
    const at = (i: number) =>
      ((rgba[i] - rgb[a]) * dr + (rgba[i + 1] - rgb[a + 1]) * dg + (rgba[i + 2] - rgb[a + 2]) * db) / len2;
    const same = (t: number, i: number, inside: boolean) => inside && Math.abs(at(i) - t) <= tol;
    hist.fill(0);
    let total = 0;
    for (let p = head[c]; p !== -1; p = next[p]) {
      const cx = p % width;
      const cy = (p - cx) / width;
      for (let y = rows[cy]; y < rows[cy + 1]; y++) {
        for (let x = cols[cx] + ((cols[cx] + y) & 1); x < cols[cx + 1]; x += 2) {
          const i = (y * sw + x) * 4;
          if (rgba[i + 3] < 128) continue;
          total++;
          const t = at(i);
          if (t < 0.1 || t > 0.9) continue;
          if (!same(t, i - 4, x > 0) && !same(t, i + 4, x < sw - 1)) continue;
          if (!same(t, i - sw * 4, y > 0) && !same(t, i + sw * 4, y < sh - 1)) continue;
          hist[Math.floor(t * 25)]++;
        }
      }
    }
    let peak = 0;
    for (let j = 2; j < hist.length; j++) peak = Math.max(peak, hist[j - 2] + hist[j - 1] + hist[j]);
    return peak * 2 > total;
  };

  const thin: number[] = [];
  for (let c = 0; c < count; c++) {
    if (parent[c] === c && bin[c] !== EMPTY && interior[c] * 10 < size[c]) thin.push(c);
  }
  thin.sort((a, b) => size[a] - size[b] || a - b);
  const touched = new Uint8Array(count);
  const mean = [0, 0, 0];
  for (const c of thin) {
    if (parent[c] !== c || touched[c]) continue;
    gather(c);
    for (let i = cands.length - 1; i >= 0; i--) if (bin[cands[i]] === EMPTY) cands.splice(i, 1);
    if (cands.length < 2) continue;
    mean[0] = mean[1] = mean[2] = 0;
    for (let p = head[c]; p !== -1; p = next[p]) {
      mean[0] += grid[p * 4];
      mean[1] += grid[p * 4 + 1];
      mean[2] += grid[p * 4 + 2];
    }
    for (let j = 0; j < 3; j++) mean[j] /= size[c];
    const pair = betweenNeighbours(mean, cands, bin, rgb);
    if (!pair || isDrawn(c, pair[0], pair[1])) continue;
    let target = cands[0];
    let targetD = Infinity;
    for (const r of cands) {
      const o = bin[r] * 3;
      const d = (rgb[o] - mean[0]) ** 2 + (rgb[o + 1] - mean[1]) ** 2 + (rgb[o + 2] - mean[2]) ** 2;
      if (d < targetD) {
        target = r;
        targetD = d;
      }
    }
    touched[absorb(c, target)] = 1;
  }

  for (let p = 0; p < n; p++) labels[p] = bin[find(comp[p])];
}

function cellStarts(src: number, dst: number): Int32Array {
  return Int32Array.from({ length: dst + 1 }, (_, i) => Math.ceil((i * src) / dst - 0.5));
}

function betweenNeighbours(
  mean: number[],
  cands: number[],
  bin: Int32Array,
  rgb: Float64Array,
): [number, number] | null {
  const [pr, pg, pb] = mean;
  for (let i = 0; i < cands.length; i++) {
    const a = bin[cands[i]] * 3;
    for (let j = i + 1; j < cands.length; j++) {
      const c = bin[cands[j]] * 3;
      const dr = rgb[c] - rgb[a], dg = rgb[c + 1] - rgb[a + 1], db = rgb[c + 2] - rgb[a + 2];
      const len2 = dr * dr + dg * dg + db * db;
      if (len2 < 1) continue;
      const t = ((pr - rgb[a]) * dr + (pg - rgb[a + 1]) * dg + (pb - rgb[a + 2]) * db) / len2;
      if (t < 0.1 || t > 0.9) continue;
      const off = Math.hypot(pr - rgb[a] - t * dr, pg - rgb[a + 1] - t * dg, pb - rgb[a + 2] - t * db);
      // empirical
      if (off <= 0.2 * Math.sqrt(len2) + 6) return [a, c];
    }
  }
  return null;
}
