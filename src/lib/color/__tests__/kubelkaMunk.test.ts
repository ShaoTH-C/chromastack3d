import { describe, it, expect } from 'vitest';
import {
  compositeStack,
  compositeStackKM,
  cumulativeStackKM,
  composite,
  type Filament,
  type Layer,
} from '../mixing';
import type { RGB } from '../conversion';
import { rgbToLinear, srgbToLinear } from '../conversion';

const WHITE: RGB = { r: 1, g: 1, b: 1 };
const BLACK: RGB = { r: 0, g: 0, b: 0 };
const RED: RGB = { r: 1, g: 0, b: 0 };
const GRAY: RGB = { r: 0.5, g: 0.5, b: 0.5 };

function makeFilament(
  id: string,
  color: RGB,
  td: number,
  tdRgb?: [number, number, number],
): Filament {
  return {
    id,
    name: id,
    brand: 'test',
    color,
    td,
    tdRgb,
    hex: '#000000',
  };
}

function makeMap(filaments: Filament[]): Map<string, Filament> {
  const m = new Map<string, Filament>();
  for (const f of filaments) m.set(f.id, f);
  return m;
}

function deltaRgb(a: RGB, b: RGB): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

describe('compositeStackKM: passthrough', () => {
  it('returns base color exactly when stack is empty', () => {
    const out = compositeStackKM([], new Map(), WHITE);
    expect(out.r).toBeCloseTo(1, 10);
    expect(out.g).toBeCloseTo(1, 10);
    expect(out.b).toBeCloseTo(1, 10);
  });

  it('returns base color exactly when all layers have zero thickness (regardless of model)', () => {
    const filaments = makeMap([makeFilament('red', RED, 0.5)]);
    const layers: Layer[] = [
      { filamentId: 'red', thickness: 0 },
      { filamentId: 'red', thickness: 0 },
    ];
    const base: RGB = { r: 0.3, g: 0.6, b: 0.9 };
    const km = compositeStackKM(layers, filaments, base);
    const bl = compositeStack(layers, filaments, base);
    expect(km.r).toBeCloseTo(base.r, 10);
    expect(km.g).toBeCloseTo(base.g, 10);
    expect(km.b).toBeCloseTo(base.b, 10);
    expect(bl.r).toBeCloseTo(base.r, 10);
    expect(bl.g).toBeCloseTo(base.g, 10);
    expect(bl.b).toBeCloseTo(base.b, 10);
  });
});

describe('compositeStackKM: thin layer over white', () => {
  it('produces a result close to but distinguishable from Beer-Lambert', () => {
    // a channel at 0 would pin K/S to its limit
    const pigment: RGB = { r: 0.6, g: 0.45, b: 0.3 };
    const filaments = makeMap([makeFilament('warm', pigment, 0.5)]);
    const layers: Layer[] = [{ filamentId: 'warm', thickness: 0.04 }];
    const km = compositeStackKM(layers, filaments, WHITE);
    const bl = compositeStack(layers, filaments, WHITE);

    const d = deltaRgb(km, bl);
    expect(d).toBeGreaterThan(1e-3);
    expect(d).toBeLessThan(0.6);
  });
});

describe('compositeStackKM: opaque limit', () => {
  it('thick solid-color layer over white converges to filament surface color (and BL agrees)', () => {
    const target: RGB = { r: 0.4, g: 0.7, b: 0.3 };
    const filaments = makeMap([makeFilament('olive', target, 0.2)]);
    const layers: Layer[] = [{ filamentId: 'olive', thickness: 5.0 }];

    const km = compositeStackKM(layers, filaments, WHITE);
    const bl = compositeStack(layers, filaments, WHITE);

    expect(km.r).toBeCloseTo(target.r, 2);
    expect(km.g).toBeCloseTo(target.g, 2);
    expect(km.b).toBeCloseTo(target.b, 2);
    expect(deltaRgb(km, bl)).toBeLessThan(0.05);
  });
});

describe('compositeStackKM: per-channel TD', () => {
  it('uses tdRgb when present, producing a result different from the broadcast-scalar case', () => {
    const pigment: RGB = { r: 0.6, g: 0.5, b: 0.4 };
    const fScalar = makeFilament('a', pigment, 0.5);
    const fPerCh = makeFilament('b', pigment, 0.5, [0.5, 3.0, 8.0]);

    const layers = (id: string): Layer[] => [{ filamentId: id, thickness: 0.3 }];

    const km1 = compositeStackKM(layers('a'), makeMap([fScalar]), WHITE);
    const km2 = compositeStackKM(layers('b'), makeMap([fPerCh]), WHITE);

    expect(deltaRgb(km1, km2)).toBeGreaterThan(0.05);
  });
});

describe('compositeStackKM: K/S inversion', () => {
  it('for a 50% linear-gray filament, R∞ recovers via thick KM layer', () => {
    const srgb05 = ((): number => {
      return 1.055 * Math.pow(0.5, 1 / 2.4) - 0.055;
    })();
    const color: RGB = { r: srgb05, g: srgb05, b: srgb05 };

    expect(srgbToLinear(srgb05)).toBeCloseTo(0.5, 6);

    const filaments = makeMap([makeFilament('mid', color, 0.5)]);
    const layers: Layer[] = [{ filamentId: 'mid', thickness: 20.0 }];
    const km = compositeStackKM(layers, filaments, BLACK);
    const kmLin = rgbToLinear(km);
    expect(kmLin.r).toBeCloseTo(0.5, 4);
    expect(kmLin.g).toBeCloseTo(0.5, 4);
    expect(kmLin.b).toBeCloseTo(0.5, 4);
  });
});

describe('compositeStackKM: substrate passthrough', () => {
  it('all-zero-thickness layers leave the base untouched (model-independent)', () => {
    const filaments = makeMap([
      makeFilament('a', RED, 0.5),
      makeFilament('b', BLACK, 0.3),
      makeFilament('c', GRAY, 0.7),
    ]);
    const layers: Layer[] = [
      { filamentId: 'a', thickness: 0 },
      { filamentId: 'b', thickness: 0 },
      { filamentId: 'c', thickness: 0 },
    ];
    const base: RGB = { r: 0.42, g: 0.69, b: 0.13 };
    const km = compositeStackKM(layers, filaments, base);
    const bl = compositeStack(layers, filaments, base);
    expect(km.r).toBeCloseTo(base.r, 10);
    expect(km.g).toBeCloseTo(base.g, 10);
    expect(km.b).toBeCloseTo(base.b, 10);
    expect(bl).toEqual(km);
  });

  it('cumulativeStackKM returns layers.length + 1 entries with base at index 0', () => {
    const filaments = makeMap([makeFilament('red', RED, 0.5)]);
    const layers: Layer[] = [
      { filamentId: 'red', thickness: 0.1 },
      { filamentId: 'red', thickness: 0.1 },
    ];
    const out = cumulativeStackKM(layers, filaments, WHITE);
    expect(out).toHaveLength(layers.length + 1);
    expect(out[0]).toEqual(WHITE);
  });
});

describe('composite() hub dispatcher', () => {
  const filaments = makeMap([makeFilament('red', RED, 0.5)]);
  const layers: Layer[] = [{ filamentId: 'red', thickness: 0.12 }];

  it('routes to Beer-Lambert when model is "beerLambert" or absent', () => {
    const expected = compositeStack(layers, filaments, WHITE);
    const viaModel = composite(layers, filaments, { base: WHITE, model: 'beerLambert' });
    const viaDefault = composite(layers, filaments, { base: WHITE });
    expect(viaModel).toEqual(expected);
    expect(viaDefault).toEqual(expected);
  });

  it('routes to Kubelka-Munk when model is "kubelkaMunk"', () => {
    const expected = compositeStackKM(layers, filaments, WHITE);
    const viaModel = composite(layers, filaments, { base: WHITE, model: 'kubelkaMunk' });
    expect(viaModel).toEqual(expected);
    const bl = compositeStack(layers, filaments, WHITE);
    expect(deltaRgb(viaModel, bl)).toBeGreaterThan(1e-3);
  });
});
