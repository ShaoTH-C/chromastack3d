import { describe, it, expect } from 'vitest';
import {
  compositeStack,
  cumulativeStack,
  type Filament,
  type Layer,
} from '../mixing';
import type { RGB } from '../conversion';
import { rgbToLinear } from '../conversion';

const WHITE: RGB = { r: 1, g: 1, b: 1 };
const BLACK: RGB = { r: 0, g: 0, b: 0 };
const RED: RGB = { r: 1, g: 0, b: 0 };

function makeFilament(id: string, color: RGB, td: number): Filament {
  return { id, name: id, brand: 'test', color, td, hex: '#000000' };
}

function makeMap(filaments: Filament[]): Map<string, Filament> {
  const m = new Map<string, Filament>();
  for (const f of filaments) m.set(f.id, f);
  return m;
}

function luminance(rgb: RGB): number {
  const lin = rgbToLinear(rgb);
  return 0.2126 * lin.r + 0.7152 * lin.g + 0.0722 * lin.b;
}

describe('compositeStack', () => {
  it('returns base color exactly when stack is empty', () => {
    const out = compositeStack([], new Map(), WHITE);
    expect(out.r).toBeCloseTo(1, 10);
    expect(out.g).toBeCloseTo(1, 10);
    expect(out.b).toBeCloseTo(1, 10);
  });

  it('returns base color exactly for any non-empty layers when all thicknesses are 0', () => {
    const filaments = makeMap([makeFilament('black', BLACK, 0.5)]);
    const layers: Layer[] = [
      { filamentId: 'black', thickness: 0 },
      { filamentId: 'black', thickness: 0 },
    ];
    const out = compositeStack(layers, filaments, WHITE);
    expect(out.r).toBeCloseTo(1, 10);
    expect(out.g).toBeCloseTo(1, 10);
    expect(out.b).toBeCloseTo(1, 10);
  });

  it('returns base color when filament id is unknown', () => {
    const out = compositeStack(
      [{ filamentId: 'ghost', thickness: 1.0 }],
      new Map(),
      RED,
    );
    expect(out.r).toBeCloseTo(1, 10);
    expect(out.g).toBeCloseTo(0, 10);
    expect(out.b).toBeCloseTo(0, 10);
  });

  it('drives result toward near-black for a thick black layer over white', () => {
    const filaments = makeMap([makeFilament('black', BLACK, 0.5)]);
    const out = compositeStack(
      [{ filamentId: 'black', thickness: 5.0 }],
      filaments,
      WHITE,
    );
    expect(out.r).toBeLessThan(0.05);
    expect(out.g).toBeLessThan(0.05);
    expect(out.b).toBeLessThan(0.05);
  });

  it('monotonic darkening: doubling thickness of an opaque filament lowers luminance', () => {
    const dark: RGB = { r: 0.05, g: 0.05, b: 0.05 };
    const filaments = makeMap([makeFilament('dark', dark, 0.5)]);
    const thin = compositeStack(
      [{ filamentId: 'dark', thickness: 0.2 }],
      filaments,
      WHITE,
    );
    const thick = compositeStack(
      [{ filamentId: 'dark', thickness: 0.4 }],
      filaments,
      WHITE,
    );
    expect(luminance(thick)).toBeLessThan(luminance(thin));
  });
});

describe('cumulativeStack', () => {
  it('returns layers.length + 1 entries', () => {
    const filaments = makeMap([
      makeFilament('a', RED, 0.5),
      makeFilament('b', { r: 0, g: 1, b: 0 }, 0.5),
    ]);
    const layers: Layer[] = [
      { filamentId: 'a', thickness: 0.2 },
      { filamentId: 'b', thickness: 0.2 },
      { filamentId: 'a', thickness: 0.2 },
    ];
    const out = cumulativeStack(layers, filaments, WHITE);
    expect(out).toHaveLength(layers.length + 1);
  });

  it('first entry equals base exactly', () => {
    const base: RGB = { r: 0.42, g: 0.69, b: 0.13 };
    const out = cumulativeStack([], new Map(), base);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(base);
  });

  it('last entry equals compositeStack of the same inputs', () => {
    const filaments = makeMap([makeFilament('red', RED, 0.6)]);
    const layers: Layer[] = [
      { filamentId: 'red', thickness: 0.15 },
      { filamentId: 'red', thickness: 0.15 },
    ];
    const cum = cumulativeStack(layers, filaments, WHITE);
    const single = compositeStack(layers, filaments, WHITE);
    const last = cum[cum.length - 1];
    expect(last.r).toBeCloseTo(single.r, 10);
    expect(last.g).toBeCloseTo(single.g, 10);
    expect(last.b).toBeCloseTo(single.b, 10);
  });
});
