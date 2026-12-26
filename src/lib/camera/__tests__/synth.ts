import { linearToSrgb } from '../../color/conversion';
import type { Filament } from '../../color/mixing';
import {
  GAP_MM,
  MARGIN_MM,
  PATCH_MM,
  STACK_LAYERS,
  markRects,
  stackReflectance,
  type CardLayout,
  type Rect,
} from '../../calibration/card';
import { applyHomography, fromQuad, invertHomography, type Point2, type Quad } from '../homography';
import type { Photo } from '../marks';

type Triple = [number, number, number];

export interface Shot {
  width: number;
  height: number;
  corners: Quad;
  light?: [number, number];
  cast?: Triple;
  gamma?: number;
  mix?: number;
  exposure?: number;
  noise?: number;
  blur?: number;
  soft?: number;
  background?: Triple;
  glare?: { x: number; y: number; r: number; boost?: number };
  shade?: Rect & { light: number };
  clutter?: { x: number; y: number; size: number; hole?: number }[];
  samples?: number;
  seed?: number;
}

function cardCorners(layout: CardLayout): Quad {
  return [
    { x: 0, y: 0 },
    { x: layout.width, y: 0 },
    { x: layout.width, y: layout.height },
    { x: 0, y: layout.height },
  ];
}

// degrees, with the phone at 30 cm
export function pose(
  layout: CardLayout,
  width: number,
  height: number,
  { angle = 0, tilt = 0, fill = 0.85 }: { angle?: number; tilt?: number; fill?: number } = {},
): Quad {
  const a = (angle * Math.PI) / 180;
  const t = (tilt * Math.PI) / 180;
  const far = 300;
  const seen = cardCorners(layout).map((p) => {
    const x0 = p.x - layout.width / 2;
    const y0 = p.y - layout.height / 2;
    const x = x0 * Math.cos(a) - y0 * Math.sin(a);
    const y = x0 * Math.sin(a) + y0 * Math.cos(a);
    const depth = far + y * Math.sin(t);
    return { x: (x * far) / depth, y: (y * Math.cos(t) * far) / depth };
  });
  const xs = seen.map((p) => p.x);
  const ys = seen.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const s = fill * Math.min(width / (x1 - x0), height / (y1 - y0));
  return seen.map((p) => ({
    x: width / 2 + (p.x - (x0 + x1) / 2) * s,
    y: height / 2 + (p.y - (y0 + y1) / 2) * s,
  })) as Quad;
}

const CURVE = Float32Array.from({ length: 65537 }, (_, i) => linearToSrgb(i / 16384));

export function onPhoto(layout: CardLayout, corners: Quad, points: Point2[]): Point2[] {
  const H = fromQuad(cardCorners(layout), corners);
  return points.map((p) => applyHomography(H, p.x, p.y));
}

export function marksOf(layout: CardLayout, corners: Quad): Point2[] {
  return onPhoto(layout, corners, layout.finders.map((f) => ({ x: f.cx, y: f.cy })));
}

export function renderCard(layout: CardLayout, filaments: Map<string, Filament>, shot: Shot): Photo {
  const { width: w, height: h } = shot;
  const { spec } = layout;
  const white = stackReflectance(new Array<string>(STACK_LAYERS).fill(spec.baseId), spec.baseId, filaments);
  const rel = (stack: string[]): Triple => {
    const r = stackReflectance(stack, spec.baseId, filaments);
    return [r[0] / white[0], r[1] / white[1], r[2] / white[2]];
  };
  const pitch = PATCH_MM + GAP_MM;
  const cells = new Map<number, Triple>();
  for (const p of layout.patches) cells.set(p.row * layout.cols + p.col, rel(p.stack));
  const marks = markRects(layout);
  const markColor = rel(spec.mark);
  const one: Triple = [1, 1, 1];
  const bg = shot.background ?? [0.25, 0.22, 0.2];
  const thing: Triple = [0.03, 0.03, 0.03];
  const clutter = shot.clutter ?? [];
  const colorAt = (x: number, y: number): Triple => {
    if (x < 0 || y < 0 || x >= layout.width || y >= layout.height) {
      for (const c of clutter) {
        const d = Math.max(Math.abs(x - c.x), Math.abs(y - c.y));
        if (d < c.size / 2 && d >= (c.hole ?? 0) / 2) return thing;
      }
      return bg;
    }
    const col = Math.floor((x - MARGIN_MM) / pitch);
    const row = Math.floor((y - MARGIN_MM) / pitch);
    if (col < 0 || row < 0 || col >= layout.cols || row >= layout.rows) return one;
    if (x - MARGIN_MM - col * pitch >= PATCH_MM || y - MARGIN_MM - row * pitch >= PATCH_MM) return one;
    const cell = cells.get(row * layout.cols + col);
    if (cell) return cell;
    for (const m of marks) if (x >= m.x0 && x < m.x1 && y >= m.y0 && y < m.y1) return markColor;
    return one;
  };

  const m = invertHomography(fromQuad(cardCorners(layout), shot.corners));
  const [l0, l1] = shot.light ?? [1, 1];
  const cast = shot.cast ?? one;
  const gamma = shot.gamma ?? 1;
  const mix = shot.mix ?? 0;
  const exposure = shot.exposure ?? 0.85;
  const soft = shot.soft ?? 0;
  const { glare, shade } = shot;
  const n = shot.samples ?? 2;
  const lin = new Float32Array(w * h * 3);
  const acc = [0, 0, 0];
  const per = 1 / (n * n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      acc[0] = acc[1] = acc[2] = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const u = (sx + 0.5) / n - 0.5;
          const v = (sy + 0.5) / n - 0.5;
          const px = x + u;
          const py = y + v;
          const d = m[2][0] * px + m[2][1] * py + m[2][2];
          const cx = (m[0][0] * px + m[0][1] * py + m[0][2]) / d + u * soft;
          const cy = (m[1][0] * px + m[1][1] * py + m[1][2]) / d + v * soft;
          const c = colorAt(cx, cy);
          let boost = 1;
          if (glare && Math.hypot(cx - glare.x, cy - glare.y) < glare.r) boost = glare.boost ?? 3;
          if (shade && cx >= shade.x0 && cx < shade.x1 && cy >= shade.y0 && cy < shade.y1) boost *= shade.light;
          for (let k = 0; k < 3; k++) acc[k] += c[k] * boost;
        }
      }
      const light = l0 + ((l1 - l0) * x) / w;
      const o = (y * w + x) * 3;
      const sum = (acc[0] + acc[1] + acc[2]) * per;
      for (let k = 0; k < 3; k++) {
        const v = Math.max(acc[k] * per * (1 - 3 * mix) + mix * sum, 0);
        lin[o + k] = (gamma === 1 ? v : Math.pow(v, gamma)) * light * cast[k];
      }
    }
  }
  let src = lin;
  const radius = shot.blur ?? 0;
  if (radius > 0) {
    for (const horizontal of [true, false]) {
      const dst = new Float32Array(src.length);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          for (let k = 0; k < 3; k++) {
            let s = 0;
            let count = 0;
            for (let d = -radius; d <= radius; d++) {
              const xx = horizontal ? x + d : x;
              const yy = horizontal ? y : y + d;
              if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
              s += src[(yy * w + xx) * 3 + k];
              count++;
            }
            dst[(y * w + x) * 3 + k] = s / count;
          }
        }
      }
      src = dst;
    }
  }
  let seed = shot.seed ?? 1;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  const scale = linearToSrgb(1) * exposure;
  const noise = shot.noise ?? 0;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let k = 0; k < 3; k++) {
      const v = CURVE[Math.round(Math.min(src[i * 3 + k], 4) * 16384)] * scale + noise * 2 * rand();
      data[i * 4 + k] = Math.round(Math.min(1, Math.max(0, v)) * 255);
    }
    data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}
