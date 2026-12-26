import type { SourceImage } from './contract';
import { pixelToLab } from './pixelLab';

const BUCKET = 6;
const MIN_SHARE = 0.25;
const MAX_COLORS = 3;
// 8-bit distance, past it a pixel is no longer a blend
const OWN_COLOR = 30;

export interface BorderColor {
  lab: number[];
  rgb: number[];
}

export function borderColors(src: SourceImage): BorderColor[] {
  const { rgba, width: w, height: h } = src;
  const buckets = new Map<number, { n: number; sum: number[] }>();
  const lab = new Float32Array(3);
  let total = 0;
  const add = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    if (rgba[i + 3] < 128) return;
    pixelToLab(rgba[i], rgba[i + 1], rgba[i + 2], lab, 0);
    const key =
      Math.floor(lab[0] / BUCKET) * 4096 +
      Math.floor((lab[1] + 128) / BUCKET) * 64 +
      Math.floor((lab[2] + 128) / BUCKET);
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { n: 0, sum: [0, 0, 0, 0, 0, 0] }));
    b.n++;
    b.sum[0] += lab[0];
    b.sum[1] += lab[1];
    b.sum[2] += lab[2];
    b.sum[3] += rgba[i];
    b.sum[4] += rgba[i + 1];
    b.sum[5] += rgba[i + 2];
    total++;
  };
  for (let x = 0; x < w; x++) {
    add(x, 0);
    if (h > 1) add(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    add(0, y);
    if (w > 1) add(w - 1, y);
  }
  return [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .filter((b, i) => i === 0 || b.n >= total * MIN_SHARE)
    .slice(0, MAX_COLORS)
    .map(({ n, sum }) => ({
      lab: [sum[0] / n, sum[1] / n, sum[2] / n],
      rgb: [sum[3] / n, sum[4] / n, sum[5] / n],
    }));
}

export function removeBackground(src: SourceImage, tolerance: number): SourceImage {
  const { width: w, height: h } = src;
  const n = w * h;
  const colors = borderColors(src);
  if (colors.length === 0) return src;

  const limit = tolerance * tolerance;
  const lab = new Float32Array(3);
  const match = (p: number): number => {
    const i = p * 4;
    pixelToLab(src.rgba[i], src.rgba[i + 1], src.rgba[i + 2], lab, 0);
    let best = -1;
    let bestD = limit;
    for (let c = 0; c < colors.length; c++) {
      const [l, a, b] = colors[c].lab;
      const d = (lab[0] - l) ** 2 + (lab[1] - a) ** 2 + (lab[2] - b) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  };

  // 0 untested, 1 kept, 2 already empty, 3 + c cut as border colour c
  const state = new Uint8Array(n);
  const queue = new Int32Array(n);
  let tail = 0;
  let cut = 0;
  const visit = (p: number) => {
    if (state[p]) return;
    if (src.rgba[p * 4 + 3] < 128) state[p] = 2;
    else {
      const c = match(p);
      state[p] = c < 0 ? 1 : 3 + c;
      if (c < 0) return;
      cut++;
    }
    queue[tail++] = p;
  };
  for (let x = 0; x < w; x++) {
    visit(x);
    visit(n - w + x);
  }
  for (let y = 0; y < h; y++) {
    visit(y * w);
    visit(y * w + w - 1);
  }
  for (let head = 0; head < tail; head++) {
    const p = queue[head];
    const x = p % w;
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p < n - w) visit(p + w);
  }
  if (cut === 0) return src;

  const rgba = new Uint8ClampedArray(src.rgba);
  for (let p = 0; p < n; p++) if (state[p] >= 3) rgba[p * 4 + 3] = 0;
  softenEdge(src.rgba, rgba, state, w, h, colors);
  return { rgba, width: w, height: h, name: src.name };
}

function softenEdge(
  from: Uint8ClampedArray,
  to: Uint8ClampedArray,
  state: Uint8Array,
  w: number,
  h: number,
  colors: BorderColor[],
): void {
  const near = [-1, 0, 1];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (state[p] > 1) continue;
      let cut = -1;
      for (const dy of near) {
        for (const dx of near) {
          const q = (y + dy) * w + x + dx;
          if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h || state[q] < 3) continue;
          cut = state[q] - 3;
        }
      }
      if (cut < 0) continue;
      const back = colors[cut].rgb;
      const off = (q: number, ch: number) => from[q * 4 + ch] - back[ch];
      let pure = p;
      let far = 0;
      for (const dy of near) {
        for (const dx of near) {
          const q = (y + dy) * w + x + dx;
          if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h || state[q] > 1) continue;
          const d = off(q, 0) ** 2 + off(q, 1) ** 2 + off(q, 2) ** 2;
          if (d > far) {
            far = d;
            pure = q;
          }
        }
      }
      if (pure === p) continue;
      const share = (off(p, 0) * off(pure, 0) + off(p, 1) * off(pure, 1) + off(p, 2) * off(pure, 2)) / far;
      const stray = [0, 1, 2].reduce((sum, ch) => sum + (off(p, ch) - share * off(pure, ch)) ** 2, 0);
      if (share >= 1 || stray > OWN_COLOR * OWN_COLOR) continue;
      const i = p * 4;
      to[i + 3] = from[i + 3] * Math.max(0, share);
      if (share <= 0) continue;
      for (let ch = 0; ch < 3; ch++) to[i + ch] = back[ch] + off(p, ch) / share;
    }
  }
}
