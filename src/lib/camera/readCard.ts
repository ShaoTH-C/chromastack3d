import { srgbToLinear } from '../color/conversion';
import { GAP_MM, type CardLayout } from '../calibration/card';
import { applyHomography, type Matrix3x3, type Quad } from './homography';
import type { Photo } from './marks';
import { cardToPhoto, checkMarks } from './rings';

type Triple = [number, number, number];

export type SkipReason = 'glare' | 'shadow' | 'uneven' | 'unread';
export type PhotoProblem = 'dark' | 'overexposed' | 'small' | 'offMarks';

export interface PatchReading {
  // in the photo's own primaries
  ratio: Triple;
  // channels that hit the top, the real value may be higher
  clipped: boolean[];
  skip?: SkipReason;
  outline: Quad;
}

export interface CardReading {
  patches: PatchReading[];
  problem?: PhotoProblem;
  blurry: boolean;
  scale: number;
  // what the card lies on, relative to its white
  around?: Triple;
}

const LINEAR = Float64Array.from({ length: 256 }, (_, v) => srgbToLinear(v / 255));
const CLIP = 250;
const SAMPLE = 11;
const HOT = 0.05;
// The plastic glows sideways for about a millimetre
const INNER = 0.5;
const DARK_LEVEL = 70;
const BLURRY_MM = 1.1;
const AROUND_MM = [3, 5.5, 8];
const AROUND_STEPS = 12;

interface Sample {
  mean: Triple;
  spread: number;
  hot: Triple;
  // share with any and with every channel at the top
  clipped: number;
  blown: number;
}

function sample(photo: Photo, H: Matrix3x3, cx: number, cy: number, side: number, n: number): Sample | null {
  const { width: w, height: h, data } = photo;
  const ch: number[][] = [[], [], []];
  const hot: Triple = [0, 0, 0];
  let clipped = 0;
  let blown = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const p = applyHomography(H, cx + ((i + 0.5) / n - 0.5) * side, cy + ((j + 0.5) / n - 0.5) * side);
      const x = Math.round(p.x);
      const y = Math.round(p.y);
      if (!(x >= 0 && y >= 0 && x < w && y < h)) return null;
      const o = (y * w + x) * 4;
      let top = 0;
      for (let c = 0; c < 3; c++) {
        ch[c].push(LINEAR[data[o + c]]);
        if (data[o + c] < CLIP) continue;
        hot[c]++;
        top++;
      }
      if (top > 0) clipped++;
      if (top === 3) blown++;
    }
  }
  const mean: Triple = [0, 0, 0];
  let spread = 0;
  const cut = Math.floor(n * n * 0.2);
  for (let c = 0; c < 3; c++) {
    const v = ch[c].sort((a, b) => a - b);
    let s = 0;
    for (let k = cut; k < v.length - cut; k++) s += v[k];
    mean[c] = s / (v.length - 2 * cut);
    spread = Math.max(spread, v[v.length - 1 - cut] - v[cut]);
  }
  const all = n * n;
  return { mean, spread, hot: [hot[0] / all, hot[1] / all, hot[2] / all], clipped: clipped / all, blown: blown / all };
}

const median = (v: number[]) => {
  const s = v.slice().sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};

const brightness = (c: Triple) => 0.22 * c[0] + 0.7 * c[1] + 0.08 * c[2];

function surroundings(photo: Photo, H: Matrix3x3, { width: w, height: h }: CardLayout, white: Triple): Triple | undefined {
  const sum: Triple = [0, 0, 0];
  let n = 0;
  let tries = 0;
  for (const d of AROUND_MM) {
    for (let k = 0; k < AROUND_STEPS; k++) {
      const u = (k + 0.5) / AROUND_STEPS;
      for (const [x, y] of [[u * w, -d], [u * w, h + d], [-d, u * h], [w + d, u * h]]) {
        tries++;
        const s = sample(photo, H, x, y, 1.5, 4);
        if (!s) continue;
        n++;
        for (let c = 0; c < 3; c++) sum[c] += s.mean[c];
      }
    }
  }
  if (n < tries / 4) return undefined;
  return [sum[0] / n / white[0], sum[1] / n / white[1], sum[2] / n / white[2]];
}

function dim(photo: Photo): boolean {
  const { width: w, height: h, data } = photo;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 20000)));
  let bright = 0;
  let n = 0;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const o = (y * w + x) * 4;
      if (Math.max(data[o], data[o + 1], data[o + 2]) >= DARK_LEVEL) bright++;
      n++;
    }
  }
  return bright < 0.02 * n;
}

export function readCard(photo: Photo, layout: CardLayout, marks: Quad): CardReading {
  const H = cardToPhoto(layout, marks);
  if (!H) return { patches: [], problem: 'offMarks', blurry: false, scale: 0 };
  const at = (x: number, y: number) => applyHomography(H, x, y);
  const [tl, tr] = [at(0, 0), at(layout.width, 0)];
  const scale = Math.hypot(tr.x - tl.x, tr.y - tl.y) / layout.width;

  const whites: (Triple | undefined)[] = [];
  let clippedWhites = 0;
  let whiteCount = 0;
  const patches = layout.patches.map((p, i): PatchReading => {
    const outline: Quad = [at(p.x0, p.y0), at(p.x1, p.y0), at(p.x1, p.y1), at(p.x0, p.y1)];
    const side = p.x1 - p.x0;
    const s = sample(photo, H, (p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, side * INNER, SAMPLE);
    const corners: Sample[] = [];
    for (const x of [p.x0 - GAP_MM / 2, p.x1 + GAP_MM / 2]) {
      for (const y of [p.y0 - GAP_MM / 2, p.y1 + GAP_MM / 2]) {
        const c = sample(photo, H, x, y, GAP_MM * 0.4, 5);
        if (c) corners.push(c);
      }
    }
    const unread: PatchReading = { ratio: [0, 0, 0], clipped: [], skip: 'unread', outline };
    if (!s || corners.length < 2) return unread;
    whiteCount += corners.length;
    const usable = corners.filter((c) => c.clipped <= 0.2);
    clippedWhites += corners.length - usable.length;
    const pool = usable.length >= 2 ? usable : corners;
    const lum = median(pool.map((c) => c.mean[1]));
    const good = pool.filter((c) => Math.abs(c.mean[1] - lum) < 0.12 * lum);
    const white: Triple = [0, 0, 0];
    for (const c of good) for (let k = 0; k < 3; k++) white[k] += c.mean[k] / good.length;
    if (good.length === 0 || Math.min(...white) <= 0) return unread;
    if (pool === usable) whites[i] = white;
    const ratio: Triple = [s.mean[0] / white[0], s.mean[1] / white[1], s.mean[2] / white[2]];
    const clipped = s.hot.map((v) => v > HOT);
    let skip: SkipReason | undefined;
    if (pool === corners || s.blown > HOT || brightness(ratio) > 1.12) skip = 'glare';
    else if (good.length < 2 || s.spread > 0.12 * white[1] + 0.25 * s.mean[1]) skip = 'uneven';
    return { ratio, clipped, skip, outline };
  });

  const level = median(whites.flatMap((w) => (w ? [Math.max(...w)] : [])));
  patches.forEach((p, i) => {
    const w = whites[i];
    if (!p.skip && w && Math.max(...w) < 0.45 * level) p.skip = 'shadow';
  });

  const checks = checkMarks(photo, layout, marks) ?? [];
  const on = checks.length > 0 && checks.every((c) => c.on);
  let problem: PhotoProblem | undefined;
  if (scale < 2.5) problem = 'small';
  else if (!on) problem = dim(photo) ? 'dark' : 'offMarks';
  else if (whiteCount > 0 && clippedWhites / whiteCount > 0.2) problem = 'overexposed';
  else if (level < LINEAR[DARK_LEVEL]) problem = 'dark';
  const lit = whites.flatMap((w) => (w ? [w] : []));
  const typical = [0, 1, 2].map((c) => median(lit.map((w) => w[c]))) as Triple;
  const around = on && lit.length > 0 ? surroundings(photo, H, layout, typical) : undefined;
  return { patches, problem, blurry: on && median(checks.flatMap((c) => c.widths)) > BLURRY_MM, scale, around };
}
