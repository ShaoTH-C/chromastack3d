import { describe, expect, it } from 'vitest';
import { P3_TO_SRGB, SRGB_TO_P3, outsideSrgb, times } from '../p3';

const photo = (px: number[], n = 4000) => Uint8ClampedArray.from({ length: n * 4 }, (_, i) => px[i % 4]);

describe('Display P3', () => {
  it('goes to P3 and back', () => {
    const there = times(SRGB_TO_P3, [0.1, 0.5, 0.9]);
    times(P3_TO_SRGB, there).forEach((v, c) => expect(v).toBeCloseTo([0.1, 0.5, 0.9][c], 5));
    times(SRGB_TO_P3, [1, 1, 1]).forEach((v) => expect(v).toBeCloseTo(1, 5));
  });

  it('knows a colour that sRGB cannot show', () => {
    expect(outsideSrgb(photo([0, 140, 255, 255]))).toBe(true);
    expect(outsideSrgb(photo([120, 130, 140, 255]))).toBe(false);
    expect(outsideSrgb(photo([255, 255, 255, 255]))).toBe(false);
  });

  it('ignores a stray pixel', () => {
    const data = photo([120, 130, 140, 255]);
    data.set([0, 255, 0, 255], 400);
    expect(outsideSrgb(data)).toBe(false);
  });
});
