import { describe, it, expect } from 'vitest';
import {
  compositeStack,
  cumulativeStack,
  type Filament,
  type Layer,
} from '../mixing';
import type { RGB } from '../conversion';

const WHITE: RGB = { r: 1, g: 1, b: 1 };

function makeFilament(
  id: string,
  color: RGB,
  td: number,
  tdRgb?: [number, number, number],
): Filament {
  return { id, name: id, brand: 'test', color, td, tdRgb, hex: '#000000' };
}

function makeMap(filaments: Filament[]): Map<string, Filament> {
  const m = new Map<string, Filament>();
  for (const f of filaments) m.set(f.id, f);
  return m;
}

describe('compositeStack: per-channel TD', () => {
  it('produces a different result with tdRgb than with scalar td when channels differ', () => {
    const surface: RGB = { r: 0.1, g: 0.8, b: 0.9 };
    const scalar = makeFilament('s', surface, 0.5);
    const perCh = makeFilament('p', surface, 0.5, [1.5, 0.3, 0.3]);
    const layer: Layer = { filamentId: 'x', thickness: 0.3 };

    const outScalar = compositeStack(
      [{ ...layer, filamentId: 's' }],
      makeMap([scalar]),
      WHITE,
    );
    const outPerCh = compositeStack(
      [{ ...layer, filamentId: 'p' }],
      makeMap([perCh]),
      WHITE,
    );
    const maxDiff = Math.max(
      Math.abs(outScalar.r - outPerCh.r),
      Math.abs(outScalar.g - outPerCh.g),
      Math.abs(outScalar.b - outPerCh.b),
    );
    expect(maxDiff).toBeGreaterThan(0.01);
  });

  it('falls back to scalar td when tdRgb is absent (backward compat)', () => {
    const surface: RGB = { r: 0.7, g: 0.2, b: 0.4 };
    const noTdRgb = makeFilament('a', surface, 0.4);
    const explicit = makeFilament('b', surface, 99, [0.4, 0.4, 0.4]);
    const layer: Layer = { filamentId: '_', thickness: 0.25 };

    const outA = compositeStack(
      [{ ...layer, filamentId: 'a' }],
      makeMap([noTdRgb]),
      WHITE,
    );
    const outB = compositeStack(
      [{ ...layer, filamentId: 'b' }],
      makeMap([explicit]),
      WHITE,
    );
    expect(outA.r).toBeCloseTo(outB.r, 12);
    expect(outA.g).toBeCloseTo(outB.g, 12);
    expect(outA.b).toBeCloseTo(outB.b, 12);
  });

  it('tdRgb=[X,X,X] equals scalar td=X within float precision', () => {
    const X = 0.55;
    const surface: RGB = { r: 0.3, g: 0.55, b: 0.8 };
    const scalar = makeFilament('s', surface, X);
    const broadcast = makeFilament('b', surface, 999, [X, X, X]);
    const layers: Layer[] = [
      { filamentId: '_', thickness: 0.12 },
      { filamentId: '_', thickness: 0.36 },
    ];
    const outScalar = compositeStack(
      layers.map((l) => ({ ...l, filamentId: 's' })),
      makeMap([scalar]),
      WHITE,
    );
    const outBroadcast = compositeStack(
      layers.map((l) => ({ ...l, filamentId: 'b' })),
      makeMap([broadcast]),
      WHITE,
    );
    expect(outScalar.r).toBeCloseTo(outBroadcast.r, 12);
    expect(outScalar.g).toBeCloseTo(outBroadcast.g, 12);
    expect(outScalar.b).toBeCloseTo(outBroadcast.b, 12);
  });

  it('a near-opaque filament drives output toward its surface color', () => {
    const surface: RGB = { r: 0.2, g: 0.6, b: 0.4 };
    const opaque = makeFilament('o', surface, 0.01, [0.01, 0.01, 0.01]);
    const out = compositeStack(
      [{ filamentId: 'o', thickness: 1.0 }],
      makeMap([opaque]),
      WHITE,
    );
    expect(out.r).toBeCloseTo(surface.r, 2);
    expect(out.g).toBeCloseTo(surface.g, 2);
    expect(out.b).toBeCloseTo(surface.b, 2);
  });

  it('cumulativeStack also respects tdRgb (matches compositeStack at the top)', () => {
    const surface: RGB = { r: 0.4, g: 0.1, b: 0.7 };
    const fil = makeFilament('f', surface, 0.5, [0.3, 0.8, 0.2]);
    const layers: Layer[] = [
      { filamentId: 'f', thickness: 0.16 },
      { filamentId: 'f', thickness: 0.16 },
      { filamentId: 'f', thickness: 0.16 },
    ];
    const cum = cumulativeStack(layers, makeMap([fil]), WHITE);
    const top = compositeStack(layers, makeMap([fil]), WHITE);
    const last = cum[cum.length - 1];
    expect(last.r).toBeCloseTo(top.r, 10);
    expect(last.g).toBeCloseTo(top.g, 10);
    expect(last.b).toBeCloseTo(top.b, 10);
  });
});
