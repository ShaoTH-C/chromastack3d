export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const FULL_FRAME: Frame = { x: 0, y: 0, w: 1, h: 1 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function isFullFrame(f: Frame): boolean {
  return f.x < 1e-3 && f.y < 1e-3 && f.w > 1 - 2e-3 && f.h > 1 - 2e-3;
}

export function moveFrame(f: Frame, dx: number, dy: number): Frame {
  return { ...f, x: clamp(f.x + dx, 0, 1 - f.w), y: clamp(f.y + dy, 0, 1 - f.h) };
}

// ratio in frame units, ratioOf gives it in pixels
export function resizeFrame(
  f: Frame,
  handle: Handle,
  dx: number,
  dy: number,
  ratio: number | null,
  min: { w: number; h: number },
): Frame {
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');
  let left = f.x;
  let right = f.x + f.w;
  let top = f.y;
  let bottom = f.y + f.h;

  if (ratio === null) {
    if (west) left = clamp(left + dx, 0, right - min.w);
    if (east) right = clamp(right + dx, left + min.w, 1);
    if (north) top = clamp(top + dy, 0, bottom - min.h);
    if (south) bottom = clamp(bottom + dy, top + min.h, 1);
    return { x: left, y: top, w: right - left, h: bottom - top };
  }

  const cx = f.x + f.w / 2;
  const cy = f.y + f.h / 2;
  const roomW = west ? right : east ? 1 - left : 2 * Math.min(cx, 1 - cx);
  const roomH = north ? bottom : south ? 1 - top : 2 * Math.min(cy, 1 - cy);
  const sideways = west || east;
  const upright = north || south;
  const byWidth = sideways && (!upright || Math.abs(dx) >= Math.abs(dy) * ratio);
  const want = byWidth ? f.w + (west ? -dx : dx) : (f.h + (north ? -dy : dy)) * ratio;
  const w = Math.min(Math.max(want, min.w, min.h * ratio), roomW, roomH * ratio);
  const h = w / ratio;
  return {
    x: west ? right - w : east ? left : cx - w / 2,
    y: north ? bottom - h : south ? top : cy - h / 2,
    w,
    h,
  };
}

export function fitFrame(f: Frame, ratio: number): Frame {
  const w = Math.min(Math.sqrt(f.w * f.h * ratio), 1, ratio);
  const h = w / ratio;
  return moveFrame({ x: f.x + (f.w - w) / 2, y: f.y + (f.h - h) / 2, w, h }, 0, 0);
}

export function turnFrame(f: Frame, clockwise: boolean): Frame {
  return clockwise
    ? { x: 1 - f.y - f.h, y: f.x, w: f.h, h: f.w }
    : { x: f.y, y: 1 - f.x - f.w, w: f.h, h: f.w };
}

export function mirrorFrame(f: Frame): Frame {
  return { ...f, x: 1 - f.x - f.w };
}

export const FIXED_RATIOS = { '1:1': 1, '4:3': 4 / 3, '3:2': 3 / 2, '16:9': 16 / 9 };

export interface RatioChoice {
  kind: 'free' | 'original' | keyof typeof FIXED_RATIOS;
  upright: boolean;
}

export function ratioOf(choice: RatioChoice, picture: number): number | null {
  if (choice.kind === 'free') return null;
  const ratio = choice.kind === 'original' ? picture : FIXED_RATIOS[choice.kind];
  return choice.upright ? 1 / ratio : ratio;
}

export function guessRatio(ratio: number, picture: number): RatioChoice {
  const fits = (r: number) => Math.abs(ratio / r - 1) < 0.015;
  if (fits(picture)) return { kind: 'original', upright: false };
  for (const kind of Object.keys(FIXED_RATIOS) as (keyof typeof FIXED_RATIOS)[]) {
    if (fits(FIXED_RATIOS[kind])) return { kind, upright: false };
    if (fits(1 / FIXED_RATIOS[kind])) return { kind, upright: true };
  }
  return { kind: 'free', upright: false };
}
