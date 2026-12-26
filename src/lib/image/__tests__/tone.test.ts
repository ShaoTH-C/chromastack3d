import { describe, expect, it } from 'vitest';
import { rgbToLab } from '../../color/conversion';
import type { SourceImage } from '../contract';
import { labToPixel, pixelToLab } from '../pixelLab';
import { adjustTone, fitTone, lightnessSpan } from '../tone';

function pixels(...list: number[][]): SourceImage {
  return { rgba: new Uint8ClampedArray(list.flat()), width: list.length, height: 1 };
}

function labOf(img: SourceImage, p = 0): number[] {
  const out = new Float32Array(3);
  pixelToLab(img.rgba[p * 4], img.rgba[p * 4 + 1], img.rgba[p * 4 + 2], out, 0);
  return [...out];
}

const flat = { brightness: 0, contrast: 0, saturation: 0 };

describe('pixelLab', () => {
  it('knows black, white and mid grey', () => {
    expect(labOf(pixels([0, 0, 0, 255]))[0]).toBeCloseTo(0, 3);
    const white = labOf(pixels([255, 255, 255, 255]));
    expect(white[0]).toBeCloseTo(100, 2);
    expect(Math.hypot(white[1], white[2])).toBeLessThan(0.02);
    expect(labOf(pixels([119, 119, 119, 255]))[0]).toBeCloseTo(50, 0);
  });

  it('comes back to the same pixel within one step', () => {
    const lab = new Float32Array(3);
    const out = new Uint8ClampedArray(4);
    for (let r = 0; r < 256; r += 15) {
      for (let g = 0; g < 256; g += 17) {
        for (let b = 0; b < 256; b += 51) {
          pixelToLab(r, g, b, lab, 0);
          labToPixel(lab[0], lab[1], lab[2], out, 0);
          expect(Math.max(Math.abs(out[0] - r), Math.abs(out[1] - g), Math.abs(out[2] - b))).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});

describe('adjustTone', () => {
  it('returns the same object when every slider is at zero', () => {
    const img = pixels([10, 20, 30, 255]);
    expect(adjustTone(img, flat)).toBe(img);
  });

  it('brightness adds the same L* everywhere', () => {
    const img = pixels([90, 90, 90, 255], [150, 150, 150, 255]);
    const out = adjustTone(img, { ...flat, brightness: 0.2 });
    expect(labOf(out, 0)[0] - labOf(img, 0)[0]).toBeCloseTo(10, 0);
    expect(labOf(out, 1)[0] - labOf(img, 1)[0]).toBeCloseTo(10, 0);
  });

  it('contrast spreads L* around 50', () => {
    const img = pixels([100, 100, 100, 255], [150, 150, 150, 255]);
    const before = [labOf(img, 0)[0], labOf(img, 1)[0]];
    const more = adjustTone(img, { ...flat, contrast: 1 });
    expect(labOf(more, 0)[0] - 50).toBeCloseTo((before[0] - 50) * 2, 0);
    expect(labOf(more, 1)[0] - 50).toBeCloseTo((before[1] - 50) * 2, 0);
    const less = adjustTone(img, { ...flat, contrast: -1 });
    expect(labOf(less, 1)[0] - 50).toBeCloseTo((before[1] - 50) / 2, 0);
  });

  it('saturation scales the chroma and keeps the lightness', () => {
    const img = pixels([200, 80, 40, 255]);
    const [l, a, b] = labOf(img);
    const grey = adjustTone(img, { ...flat, saturation: -1 });
    expect(Math.max(...grey.rgba.slice(0, 3)) - Math.min(...grey.rgba.slice(0, 3))).toBeLessThanOrEqual(1);
    expect(labOf(grey)[0]).toBeCloseTo(l, 0);
    const half = labOf(adjustTone(img, { ...flat, saturation: -0.5 }));
    expect(Math.hypot(half[1], half[2]) / Math.hypot(a, b)).toBeCloseTo(0.5, 1);
  });

  it('leaves alpha alone and skips empty pixels', () => {
    const out = adjustTone(pixels([10, 20, 30, 0], [10, 20, 30, 90]), { ...flat, brightness: 1 });
    expect([...out.rgba.slice(0, 4)]).toEqual([10, 20, 30, 0]);
    expect(out.rgba[7]).toBe(90);
    expect(out.rgba[4]).toBeGreaterThan(100);
  });
});

describe('lightnessSpan', () => {
  it('ignores the outermost percent on each side', () => {
    const grey = [128, 128, 128, 255];
    const img = pixels([0, 0, 0, 255], [255, 255, 255, 255], ...Array.from({ length: 198 }, () => grey));
    const span = lightnessSpan(img)!;
    const l = labOf(pixels(grey))[0];
    expect(span.lo).toBeCloseTo(l, 0);
    expect(span.hi).toBeCloseTo(l, 0);
  });

  it('measures blue as the solver does', () => {
    const { lo } = lightnessSpan(pixels([0, 0, 255, 255]))!;
    expect(lo).toBeCloseTo(rgbToLab({ r: 0, g: 0, b: 1 }).l, 1);
  });

  it('spans black to white and skips what is not printed', () => {
    const img = pixels([0, 0, 0, 255], [255, 255, 255, 255], [255, 0, 0, 100]);
    expect(lightnessSpan(img)).toEqual({ lo: 0, hi: 100 });
    expect(lightnessSpan(pixels([255, 255, 255, 20]))).toBeNull();
  });
});

describe('fitTone', () => {
  const range = { lo: 49, hi: 95 };
  const after = (l: number, t: { brightness: number; contrast: number }) =>
    (l - 50) * 2 ** t.contrast + 50 + t.brightness * 50;

  it('leaves a picture that already fits alone', () => {
    expect(fitTone({ lo: 55, hi: 90 }, range)).toEqual({ brightness: 0, contrast: 0 });
    expect(fitTone({ lo: 49, hi: 95 }, range)).toEqual({ brightness: 0, contrast: 0 });
  });

  it('only shifts when the picture is narrow enough', () => {
    expect(fitTone({ lo: 30, hi: 60 }, range)).toEqual({ brightness: 0.38, contrast: 0 });
    expect(fitTone({ lo: 60, hi: 99 }, range)).toEqual({ brightness: -0.08, contrast: 0 });
  });

  it('compresses a picture that is too wide, and never stretches', () => {
    const span = { lo: 5, hi: 90 };
    const t = fitTone(span, range);
    expect(t.contrast).toBeLessThan(0);
    expect(after(span.lo, t)).toBeGreaterThan(range.lo - 1);
    expect(after(span.hi, t)).toBeLessThan(range.hi + 1);
    expect(fitTone({ lo: 60, hi: 62 }, { lo: 0, hi: 50 }).contrast).toBe(0);
  });

  it('centres what the sliders cannot compress enough', () => {
    expect(fitTone({ lo: 0, hi: 100 }, range)).toEqual({ brightness: 0.44, contrast: -1 });
  });
});
