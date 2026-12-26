import { describe, it, expect } from 'vitest';
import {
  compositeStackBLTransmissive,
  cumulativeStackBLTransmissive,
  compositeStackKMTransmissive,
  cumulativeStackKMTransmissive,
  composite,
  cumulative,
  type Filament,
  type Layer,
  type LitWhite,
} from '../mixing';
import type { RGB } from '../conversion';
import { rgbToLab, rgbToLinear } from '../conversion';
import { deltaE2000 } from '../deltaE';
import { layerRT } from '../km';
import { litWhiteGain } from '../transmissive';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';

const WHITE: RGB = { r: 1, g: 1, b: 1 };
const BLACK: RGB = { r: 0, g: 0, b: 0 };
const CYAN: RGB = { r: 0, g: 1, b: 1 };
const MAGENTA: RGB = { r: 1, g: 0, b: 1 };
const YELLOW: RGB = { r: 1, g: 1, b: 0 };

function makeFilament(
  id: string,
  color: RGB,
  td: number,
  tdRgb?: [number, number, number],
  tdRgbTransmissive?: [number, number, number],
): Filament {
  return { id, name: id, brand: 'test', color, td, tdRgb, tdRgbTransmissive, hex: '#000000' };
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

describe('compositeStackBLTransmissive: empty stack', () => {
  it('returns illuminant exactly when stack is empty', () => {
    const out = compositeStackBLTransmissive([], new Map(), WHITE);
    expect(out.r).toBeCloseTo(1, 10);
    expect(out.g).toBeCloseTo(1, 10);
    expect(out.b).toBeCloseTo(1, 10);
  });

  it('passes a non-white illuminant through unchanged', () => {
    const ill: RGB = { r: 0.7, g: 0.5, b: 0.9 };
    const out = compositeStackBLTransmissive([], new Map(), ill);
    expect(out.r).toBeCloseTo(ill.r, 6);
    expect(out.g).toBeCloseTo(ill.g, 6);
    expect(out.b).toBeCloseTo(ill.b, 6);
  });
});

describe('compositeStackBLTransmissive: single layer', () => {
  it('thin layer at d=TD with surface=(1/3,1,1) gives ≈ 1/3 R, ≈ 1 G/B linear transmittance', () => {
    const linTarget = 1 / 3;
    const srgbR = 1.055 * Math.pow(linTarget, 1 / 2.4) - 0.055;
    const pigment: RGB = { r: srgbR, g: 1, b: 1 };
    const TD = 0.5;
    const filaments = makeMap([makeFilament('cyanish', pigment, TD)]);
    const layers: Layer[] = [{ filamentId: 'cyanish', thickness: TD }];

    const out = compositeStackBLTransmissive(layers, filaments, WHITE);
    const outLin = rgbToLinear(out);
    expect(outLin.r).toBeCloseTo(1 / 3, 3);
    expect(outLin.g).toBeCloseTo(1, 3);
    expect(outLin.b).toBeCloseTo(1, 3);
  });
});

describe('compositeStackKMTransmissive: no scattering', () => {
  it('multiplies exp(-K·d) over the layers', () => {
    const dye = makeFilament('dye', { r: 0.6, g: 0.5, b: 0.4 }, 1);
    dye.km = { k: [1, 2, 3], s: [0, 0, 0] };
    const layers: Layer[] = [
      { filamentId: 'dye', thickness: 0.5 },
      { filamentId: 'dye', thickness: 1 },
    ];
    const lin = rgbToLinear(compositeStackKMTransmissive(layers, makeMap([dye]), WHITE));
    expect(lin.r).toBeCloseTo(Math.exp(-1.5), 6);
    expect(lin.g).toBeCloseTo(Math.exp(-3), 6);
    expect(lin.b).toBeCloseTo(Math.exp(-4.5), 6);
  });

  it('a standard white base shows the lamp', () => {
    const white = DEFAULT_FILAMENTS.find((f) => f.id === 'bambu-white')!;
    const lamp: RGB = { r: 1, g: 0.85, b: 0.7 };
    const out = compositeStackKMTransmissive(
      [{ filamentId: white.id, thickness: 0.84 }],
      makeMap([white]),
      lamp,
    );
    expect(deltaE2000(rgbToLab(out), rgbToLab(lamp))).toBeLessThan(1);
  });
});

describe('the lit white of a back-lit print', () => {
  const spool = (name: string) => DEFAULT_FILAMENTS.find((f) => f.id === `bambu-${name}`)!;
  const white = spool('white');
  const cyan = spool('cyan');
  const yellow = spool('yellow');
  const ownWhite = makeFilament('own-white', WHITE, 1.6);
  const lit = (layers: Layer[], ref?: LitWhite) =>
    compositeStackKMTransmissive(layers, makeMap([...DEFAULT_FILAMENTS, ownWhite]), WHITE, ref);

  it('is the gain the model used to have fixed, at 0.84 mm of library white', () => {
    const [r, g, b] = litWhiteGain(white, 0.84);
    expect(r).toBeCloseTo(2.29, 2);
    expect(g).toBeCloseTo(2.81, 2);
    expect(b).toBeCloseTo(3.18, 2);
  });

  it.each([0.4, 0.84, 2])('keeps a white base neutral at %f mm', (mm) => {
    for (const base of [white, ownWhite]) {
      const out = rgbToLab(lit([{ filamentId: base.id, thickness: mm }], { filamentId: base.id, mm }));
      expect(deltaE2000(out, rgbToLab(WHITE))).toBeLessThan(1);
    }
  });

  it('darkens a column that is thicker than the white one', () => {
    const at = (mm: number) =>
      rgbToLab(lit([{ filamentId: white.id, thickness: mm }], { filamentId: white.id, mm: 0.84 })).l;
    expect(at(0.84)).toBeGreaterThan(99.9);
    expect(at(1.48)).toBeLessThan(90);
    expect(at(2.84)).toBeLessThan(at(1.48) - 10);
  });

  it('lets a colored base keep its cast', () => {
    const out = rgbToLab(lit([{ filamentId: yellow.id, thickness: 0.84 }], { filamentId: yellow.id, mm: 0.84 }));
    expect(out.b).toBeGreaterThan(30);
  });

  it('takes the bottom layer for the base when no white is named', () => {
    const layers: Layer[] = [
      { filamentId: white.id, thickness: 0.84 },
      { filamentId: cyan.id, thickness: 0.16 },
    ];
    expect(lit(layers)).toEqual(lit(layers, { filamentId: white.id, mm: 0.84 }));
  });

  it('adds nothing without a base', () => {
    const lin = rgbToLinear(lit([{ filamentId: cyan.id, thickness: 0.08 }], { filamentId: null, mm: 0 }));
    const { k, s } = cyan.km!;
    expect(lin.r).toBeCloseTo(layerRT(k[0], s[0], 0.08).t, 6);
    expect(lin.g).toBeCloseTo(layerRT(k[1], s[1], 0.08).t, 6);
    expect(lin.b).toBeCloseTo(layerRT(k[2], s[2], 0.08).t, 6);
  });

  it('reaches composite() and cumulative() through settings.litWhite', () => {
    const layers: Layer[] = [
      { filamentId: white.id, thickness: 1.32 },
      { filamentId: cyan.id, thickness: 0.16 },
    ];
    const litWhite = { filamentId: white.id, mm: 1.48 };
    const settings = { base: BLACK, model: 'kubelkaMunk', viewingMode: 'transmissive', litWhite } as const;
    const map = makeMap(DEFAULT_FILAMENTS);
    expect(composite(layers, map, settings)).toEqual(lit(layers, litWhite));
    expect(cumulative(layers, map, settings)[2]).toEqual(lit(layers, litWhite));
  });

  it('means nothing to a front-lit print', () => {
    const layers: Layer[] = [
      { filamentId: white.id, thickness: 0.84 },
      { filamentId: cyan.id, thickness: 0.16 },
    ];
    const map = makeMap(DEFAULT_FILAMENTS);
    const front = { base: { r: 0.93, g: 0.93, b: 0.93 }, model: 'kubelkaMunk' } as const;
    const withWhite = { ...front, litWhite: { filamentId: white.id, mm: 2 } };
    expect(composite(layers, map, withWhite)).toEqual(composite(layers, map, front));
  });
});

describe('compositeStackKMTransmissive: CMY darkening', () => {
  it('stack of cyan + magenta + yellow under white illuminant produces lower L* than the illuminant', () => {
    const filaments = makeMap([
      makeFilament('c', CYAN, 0.6),
      makeFilament('m', MAGENTA, 0.6),
      makeFilament('y', YELLOW, 0.6),
    ]);
    const layers: Layer[] = [
      { filamentId: 'c', thickness: 0.16 },
      { filamentId: 'm', thickness: 0.16 },
      { filamentId: 'y', thickness: 0.16 },
    ];
    const out = compositeStackKMTransmissive(layers, filaments, WHITE);
    const labOut = rgbToLab(out);
    const labIll = rgbToLab(WHITE);
    expect(labOut.l).toBeLessThan(labIll.l - 5);
  });
});

describe('compositeStackBLTransmissive: black opaque', () => {
  it('thick black filament drives output to near zero', () => {
    const filaments = makeMap([makeFilament('black', BLACK, 0.2)]);
    const layers: Layer[] = [{ filamentId: 'black', thickness: 5.0 }];
    const out = compositeStackBLTransmissive(layers, filaments, WHITE);
    expect(out.r).toBeLessThan(0.02);
    expect(out.g).toBeLessThan(0.02);
    expect(out.b).toBeLessThan(0.02);
  });

  it('KM transmissive also drives near zero for thick black', () => {
    const filaments = makeMap([makeFilament('black', BLACK, 0.2)]);
    const layers: Layer[] = [{ filamentId: 'black', thickness: 5.0 }];
    const out = compositeStackKMTransmissive(layers, filaments, WHITE);
    expect(out.r).toBeLessThan(0.05);
    expect(out.g).toBeLessThan(0.05);
    expect(out.b).toBeLessThan(0.05);
  });
});

describe('cumulativeStack*Transmissive: shape', () => {
  it('cumulativeStackBLTransmissive returns layers.length+1 entries with illuminant at index 0', () => {
    const filaments = makeMap([makeFilament('c', CYAN, 0.5)]);
    const layers: Layer[] = [
      { filamentId: 'c', thickness: 0.1 },
      { filamentId: 'c', thickness: 0.1 },
    ];
    const out = cumulativeStackBLTransmissive(layers, filaments, WHITE);
    expect(out).toHaveLength(layers.length + 1);
    expect(out[0]).toEqual(WHITE);
  });

  it('cumulativeStackKMTransmissive returns layers.length+1 entries with illuminant at index 0', () => {
    const filaments = makeMap([makeFilament('m', MAGENTA, 0.5)]);
    const layers: Layer[] = [{ filamentId: 'm', thickness: 0.12 }];
    const out = cumulativeStackKMTransmissive(layers, filaments, WHITE);
    expect(out).toHaveLength(layers.length + 1);
    expect(out[0]).toEqual(WHITE);
  });
});

describe('composite() dispatcher: viewingMode routing', () => {
  const filaments = makeMap([makeFilament('m', MAGENTA, 0.5)]);
  const layers: Layer[] = [{ filamentId: 'm', thickness: 0.12 }];

  it('viewingMode="transmissive" + model="beerLambert" → BL transmissive', () => {
    const expected = compositeStackBLTransmissive(layers, filaments, WHITE);
    const out = composite(layers, filaments, {
      base: BLACK,
      model: 'beerLambert',
      viewingMode: 'transmissive',
      illuminant: WHITE,
    });
    expect(out).toEqual(expected);
  });

  it('viewingMode="transmissive" + model="kubelkaMunk" → KM transmissive', () => {
    const expected = compositeStackKMTransmissive(layers, filaments, WHITE);
    const out = composite(layers, filaments, {
      base: BLACK,
      model: 'kubelkaMunk',
      viewingMode: 'transmissive',
      illuminant: WHITE,
    });
    expect(out).toEqual(expected);
  });

  it('viewingMode absent → reflective (regression for existing callers)', () => {
    const warm: RGB = { r: 0.6, g: 0.45, b: 0.3 };
    const fil = makeMap([makeFilament('warm', warm, 0.5)]);
    const ls: Layer[] = [{ filamentId: 'warm', thickness: 0.12 }];
    const reflective = composite(ls, fil, { base: BLACK, model: 'beerLambert' });
    const transmissive = compositeStackBLTransmissive(ls, fil, WHITE);
    expect(deltaRgb(reflective, transmissive)).toBeGreaterThan(1e-3);
  });

  it('viewingMode="transmissive" with no illuminant defaults to white', () => {
    const expected = compositeStackBLTransmissive(layers, filaments, WHITE);
    const out = composite(layers, filaments, {
      base: BLACK,
      model: 'beerLambert',
      viewingMode: 'transmissive',
    });
    expect(out).toEqual(expected);
  });

  it('cumulative() dispatcher routes to KM transmissive on viewingMode + model', () => {
    const expected = cumulativeStackKMTransmissive(layers, filaments, WHITE);
    const out = cumulative(layers, filaments, {
      base: BLACK,
      model: 'kubelkaMunk',
      viewingMode: 'transmissive',
      illuminant: WHITE,
    });
    expect(out).toEqual(expected);
  });
});

describe('compositeStackBLTransmissive: TD precedence', () => {
  it('uses tdRgbTransmissive over tdRgb when both are set', () => {
    const pigment: RGB = { r: 0.6, g: 0.5, b: 0.4 };
    const f1 = makeFilament('f1', pigment, 0.5, [0.5, 0.5, 0.5], [3.0, 3.0, 3.0]);
    const f2 = makeFilament('f2', pigment, 0.5, [3.0, 3.0, 3.0]);
    const layers1: Layer[] = [{ filamentId: 'f1', thickness: 0.3 }];
    const layers2: Layer[] = [{ filamentId: 'f2', thickness: 0.3 }];
    const out1 = compositeStackBLTransmissive(layers1, makeMap([f1]), WHITE);
    const out2 = compositeStackBLTransmissive(layers2, makeMap([f2]), WHITE);
    expect(deltaRgb(out1, out2)).toBeLessThan(1e-6);
  });
});
