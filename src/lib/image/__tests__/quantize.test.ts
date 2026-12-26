import { describe, expect, it } from 'vitest';
import { quantizeImage } from '../quantize';
import { rgbToLab, type RGB } from '../../color/conversion';

function de76(a: RGB, b: RGB): number {
  const p = rgbToLab(a);
  const q = rgbToLab(b);
  return Math.hypot(p.l - q.l, p.a - q.a, p.b - q.b);
}

function stripes(w: number, h: number, colors: number[][]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = colors[Math.floor((x * colors.length) / w)];
      rgba.set([c[0], c[1], c[2], 255], (y * w + x) * 4);
    }
  }
  return rgba;
}

function noisy(w: number, h: number, seed = 3): Uint8ClampedArray {
  let s = seed;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000);
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const x = (p % w) / w;
    const y = Math.floor(p / w) / h;
    rgba.set([255 * x + 20 * r(), 255 * y + 20 * r(), 128 + 60 * Math.sin(9 * x * y) + 20 * r(), 255], p * 4);
  }
  return rgba;
}

describe('quantizeImage', () => {
  const truth = [
    [220, 40, 50],
    [40, 90, 200],
    [250, 210, 60],
  ];

  it('recovers a 3-colour image within ΔE76 < 1', () => {
    const q = quantizeImage(stripes(90, 60, truth), 90, 60, { paletteSize: 3 });
    expect(q.bins).toHaveLength(3);
    for (const t of truth) {
      const target = { r: t[0] / 255, g: t[1] / 255, b: t[2] / 255 };
      expect(Math.min(...q.bins.map((b) => de76(b.color, target)))).toBeLessThan(1);
    }
    expect(q.bins.reduce((s, b) => s + b.weight, 0)).toBeCloseTo(1, 9);
    q.bins.forEach((b) => expect(b.weight).toBeCloseTo(1 / 3, 2));
  });

  it('works at paletteSize 2 and 32', () => {
    const w = 96;
    const h = 64;
    const rgba = noisy(w, h);
    for (const k of [2, 32]) {
      const q = quantizeImage(rgba, w, h, { paletteSize: k });
      expect(q.bins.length).toBeGreaterThanOrEqual(2);
      expect(q.bins.length).toBeLessThanOrEqual(k);
      q.bins.forEach((b, i) => expect(b.id).toBe(`bin_${i}`));
      expect(q.bins.reduce((s, b) => s + b.weight, 0)).toBeCloseTo(1, 9);
      expect(Math.max(...q.pixelToBin)).toBeLessThan(q.bins.length);
      for (let i = 1; i < q.bins.length; i++) {
        expect(q.bins[i].pixelCount).toBeLessThanOrEqual(q.bins[i - 1].pixelCount);
      }
    }
  });

  it('throws on an rgba length mismatch', () => {
    expect(() => quantizeImage(new Uint8ClampedArray(10 * 10 * 4 - 4), 10, 10)).toThrow(/rgba.length/);
  });

  it('is deterministic', () => {
    const rgba = noisy(64, 48, 9);
    const a = quantizeImage(rgba, 64, 48, { paletteSize: 6 });
    const b = quantizeImage(rgba, 64, 48, { paletteSize: 6 });
    expect(a.bins).toEqual(b.bins);
    expect(Array.from(a.pixelToBin)).toEqual(Array.from(b.pixelToBin));
  });

  it('skips fully transparent pixels', () => {
    const rgba = stripes(40, 10, [
      [220, 40, 50],
      [0, 255, 0],
    ]);
    for (let p = 0; p < 400; p++) if (p % 40 >= 20) rgba[p * 4 + 3] = 0;
    const q = quantizeImage(rgba, 40, 10, { paletteSize: 2 });
    expect(q.bins).toHaveLength(1);
    expect(q.bins[0].pixelCount).toBe(200);
    expect(q.pixelToBin.every((v) => v === 0)).toBe(true);
  });
});
