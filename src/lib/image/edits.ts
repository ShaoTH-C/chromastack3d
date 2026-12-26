import { removeBackground } from './background';
import type { SourceImage } from './contract';
import { adjustTone } from './tone';

export interface PictureEdits {
  turns: 0 | 1 | 2 | 3;
  mirror: boolean;
  // 0 to 1 of the turned picture
  crop: { x: number; y: number; w: number; h: number } | null;
  brightness: number;
  contrast: number;
  saturation: number;
  background: number | null;
}

export const NO_EDITS: PictureEdits = {
  turns: 0,
  mirror: false,
  crop: null,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  background: null,
};

export function applyEdits(original: SourceImage, edits: PictureEdits): SourceImage {
  let img = turnImage(original, edits.turns, edits.mirror);
  if (edits.background !== null) img = removeBackground(img, edits.background);
  if (edits.crop) img = cropImage(img, edits.crop);
  return adjustTone(img, edits);
}

export function turnImage(src: SourceImage, turns: PictureEdits['turns'], mirror: boolean): SourceImage {
  if (turns === 0 && !mirror) return src;
  const { width: sw, height: sh } = src;
  const width = turns % 2 ? sh : sw;
  const height = turns % 2 ? sw : sh;
  const from = new Uint32Array(src.rgba.buffer, src.rgba.byteOffset, sw * sh);
  const to = new Uint32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = mirror ? width - 1 - x : x;
      const sx = turns === 0 ? u : turns === 1 ? y : turns === 2 ? sw - 1 - u : sw - 1 - y;
      const sy = turns === 0 ? y : turns === 1 ? sh - 1 - u : turns === 2 ? sh - 1 - y : u;
      to[y * width + x] = from[sy * sw + sx];
    }
  }
  return { rgba: new Uint8ClampedArray(to.buffer), width, height, name: src.name };
}

export function cropImage(src: SourceImage, crop: NonNullable<PictureEdits['crop']>): SourceImage {
  const x0 = Math.min(src.width - 1, Math.max(0, Math.round(crop.x * src.width)));
  const y0 = Math.min(src.height - 1, Math.max(0, Math.round(crop.y * src.height)));
  const width = Math.min(src.width - x0, Math.max(1, Math.round(crop.w * src.width)));
  const height = Math.min(src.height - y0, Math.max(1, Math.round(crop.h * src.height)));
  if (width === src.width && height === src.height) return src;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const at = ((y0 + y) * src.width + x0) * 4;
    rgba.set(src.rgba.subarray(at, at + width * 4), y * width * 4);
  }
  return { rgba, width, height, name: src.name };
}

export function sameEdits(a: PictureEdits, b: PictureEdits): boolean {
  const crop = (e: PictureEdits) => (e.crop ? [e.crop.x, e.crop.y, e.crop.w, e.crop.h].join() : '');
  return (
    a.turns === b.turns &&
    a.mirror === b.mirror &&
    a.brightness === b.brightness &&
    a.contrast === b.contrast &&
    a.saturation === b.saturation &&
    a.background === b.background &&
    crop(a) === crop(b)
  );
}
