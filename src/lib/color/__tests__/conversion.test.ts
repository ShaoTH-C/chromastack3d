import { converter, formatHex, parse, type Lab, type Rgb } from 'culori';
import { describe, expect, it } from 'vitest';
import {
  hexToRgb,
  labToRgb,
  linearToLab,
  rgbToHex,
  rgbToLab,
  rgbToLinear,
  type RGB,
} from '../conversion';

const toLab = converter('lab');
const toRgb = converter('rgb');

const STEPS = Array.from({ length: 16 }, (_, i) => (i * 17) / 255);
const cube: RGB[] = STEPS.flatMap((r) => STEPS.flatMap((g) => STEPS.map((b) => ({ r, g, b }))));

const range = (from: number, to: number, step: number) =>
  Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);

describe('against culori', () => {
  it('sRGB to Lab, to the last bit', () => {
    const off = cube.filter((c) => {
      const mine = rgbToLab(c);
      const ref = toLab({ mode: 'rgb', ...c }) as Lab;
      return mine.l !== ref.l || mine.a !== ref.a || mine.b !== ref.b;
    });
    expect(off).toEqual([]);
  });

  it('Lab to sRGB, clamped outside the gamut', () => {
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    let worst = 0;
    for (const l of range(0, 100, 10)) {
      for (const a of range(-120, 120, 24)) {
        for (const b of range(-120, 120, 24)) {
          const mine = labToRgb({ l, a, b });
          const ref = toRgb({ mode: 'lab', l, a, b }) as Rgb;
          for (const c of ['r', 'g', 'b'] as const) {
            worst = Math.max(worst, Math.abs(mine[c] - clamp(ref[c])));
          }
        }
      }
    }
    expect(worst).toBeLessThan(1e-12);
  });

  it('hex both ways', () => {
    for (const c of cube) expect(rgbToHex(c)).toBe(formatHex({ mode: 'rgb', ...c }));
    for (const hex of ['#3b82f6', '3B82F6', '#38f', '38f8', '#3b82f680']) {
      const { r, g, b } = parse(hex) as Rgb;
      expect(hexToRgb(hex)).toEqual({ r, g, b });
    }
  });
});

it('takes linear channels straight', () => {
  const c = { r: 0.2, g: 0.5, b: 0.8 };
  const { r, g, b } = rgbToLinear(c);
  expect(linearToLab(r, g, b)).toEqual(rgbToLab(c));
});

it('reads text that is no colour as white, a missing channel as 0', () => {
  expect(hexToRgb('#12')).toEqual({ r: 1, g: 1, b: 1 });
  expect(hexToRgb('')).toEqual({ r: 1, g: 1, b: 1 });
  expect(rgbToHex({ r: NaN, g: 2, b: -1 })).toBe('#00ff00');
});
