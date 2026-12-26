import { describe, expect, it } from 'vitest';
import type { SourceImage } from '../contract';
import { NO_EDITS, applyEdits, cropImage, sameEdits, turnImage, type PictureEdits } from '../edits';

function numbered(width: number, height: number): SourceImage {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) rgba.set([p, 0, 0, 255], p * 4);
  return { rgba, width, height, name: 'n.png' };
}

const reds = (img: SourceImage) => Array.from({ length: img.width * img.height }, (_, p) => img.rgba[p * 4]);

function block(size: number, paint: (x: number, y: number) => number[]): SourceImage {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) rgba.set(paint(x, y), (y * size + x) * 4);
  }
  return { rgba, width: size, height: size };
}

describe('turnImage', () => {
  const img = numbered(3, 2);

  it('turns clockwise by quarters', () => {
    const quarter = turnImage(img, 1, false);
    expect([quarter.width, quarter.height]).toEqual([2, 3]);
    expect(reds(quarter)).toEqual([3, 0, 4, 1, 5, 2]);
    expect(reds(turnImage(img, 2, false))).toEqual([5, 4, 3, 2, 1, 0]);
    expect(reds(turnImage(img, 3, false))).toEqual([2, 5, 1, 4, 0, 3]);
  });

  it('mirrors after the turn', () => {
    expect(reds(turnImage(img, 0, true))).toEqual([2, 1, 0, 5, 4, 3]);
    expect(reds(turnImage(img, 1, true))).toEqual([0, 3, 1, 4, 2, 5]);
  });

  it('four quarters give the picture back', () => {
    let out = img;
    for (let i = 0; i < 4; i++) out = turnImage(out, 1, false);
    expect(reds(out)).toEqual(reds(img));
    expect(out.name).toBe('n.png');
  });

  it('returns the same object when nothing turns', () => {
    expect(turnImage(img, 0, false)).toBe(img);
  });
});

describe('cropImage', () => {
  it('keeps the part inside the frame', () => {
    const out = cropImage(numbered(4, 4), { x: 0.25, y: 0.5, w: 0.5, h: 0.5 });
    expect([out.width, out.height]).toEqual([2, 2]);
    expect(reds(out)).toEqual([9, 10, 13, 14]);
  });

  it('never leaves the picture and keeps at least a pixel', () => {
    const img = numbered(4, 4);
    expect(reds(cropImage(img, { x: 0.9, y: 0.9, w: 0.5, h: 0.01 }))).toEqual([15]);
    expect(cropImage(img, { x: 0, y: 0, w: 1, h: 1 })).toBe(img);
  });
});

describe('applyEdits', () => {
  it('returns the upload itself without edits', () => {
    const img = numbered(3, 2);
    expect(applyEdits(img, NO_EDITS)).toBe(img);
    expect(applyEdits(img, { ...NO_EDITS })).toBe(img);
  });

  it('turns before it crops', () => {
    const edits: PictureEdits = { ...NO_EDITS, turns: 1, crop: { x: 0, y: 0, w: 0.5, h: 1 } };
    expect(reds(applyEdits(numbered(3, 2), edits))).toEqual([3, 4, 5]);
  });

  it('cuts the background before the crop, so a crop inside the picture still loses it', () => {
    const white = [255, 255, 255, 255];
    const img = block(8, (x, y) => (x >= 3 && x <= 4 && y >= 3 && y <= 4 ? [0, 0, 0, 255] : white));
    const edits: PictureEdits = { ...NO_EDITS, background: 10, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };
    const out = applyEdits(img, edits);
    expect([out.width, out.height]).toEqual([4, 4]);
    const alpha = Array.from({ length: 16 }, (_, p) => out.rgba[p * 4 + 3]);
    expect(alpha).toEqual([0, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 0, 0, 0]);
    expect(applyEdits(img, { ...edits, background: null }).rgba[3]).toBe(255);
  });

  it('tones last and leaves the upload untouched', () => {
    const img = block(4, () => [120, 120, 120, 255]);
    const out = applyEdits(img, { ...NO_EDITS, brightness: 0.4 });
    expect(out.rgba[0]).toBeGreaterThan(160);
    expect(img.rgba[0]).toBe(120);
  });
});

describe('sameEdits', () => {
  it('compares every field, the crop by value', () => {
    const crop = { x: 0.1, y: 0.2, w: 0.5, h: 0.5 };
    expect(sameEdits(NO_EDITS, { ...NO_EDITS })).toBe(true);
    expect(sameEdits({ ...NO_EDITS, crop }, { ...NO_EDITS, crop: { ...crop } })).toBe(true);
    expect(sameEdits({ ...NO_EDITS, crop }, NO_EDITS)).toBe(false);
    expect(sameEdits({ ...NO_EDITS, crop }, { ...NO_EDITS, crop: { ...crop, w: 0.4 } })).toBe(false);
    expect(sameEdits({ ...NO_EDITS, background: 12 }, NO_EDITS)).toBe(false);
    expect(sameEdits({ ...NO_EDITS, turns: 1 }, NO_EDITS)).toBe(false);
    expect(sameEdits({ ...NO_EDITS, saturation: 0.1 }, NO_EDITS)).toBe(false);
  });
});
