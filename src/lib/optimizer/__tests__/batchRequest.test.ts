import { describe, it, expect } from 'vitest';
import {
  alignSlots,
  binTargets,
  buildBatchRequest,
  solveKey,
  type BatchSolveInputs,
} from '../batchRequest';
import type { Filament, PrintSettings } from '../../color/mixing';
import type { RGB } from '../../color/conversion';
import type { PaletteBin } from '../../image/contract';

const WHITE: RGB = { r: 1, g: 1, b: 1 };
const WARM: RGB = { r: 1, g: 0.78, b: 0.52 };

function fil(id: string, color: RGB, td = 1.5): Filament {
  return { id, name: id, brand: 'test', color, td, hex: '#000000' };
}

const LIB: Filament[] = [
  fil('w', WHITE),
  fil('c', { r: 0, g: 0.53, b: 0.84 }),
  fil('m', { r: 0.93, g: 0, b: 0.55 }),
  fil('y', { r: 0.96, g: 0.93, b: 0.16 }),
  fil('k', { r: 0.02, g: 0.02, b: 0.02 }),
  fil('x', { r: 0.4, g: 0.7, b: 0.3 }),
];

const KM: PrintSettings = {
  base: WHITE,
  layerStep: 0.08,
  model: 'kubelkaMunk',
  viewingMode: 'reflective',
  illuminant: WHITE,
};

function inputs(over: Partial<BatchSolveInputs> = {}): BatchSolveInputs {
  return {
    filaments: LIB,
    amsSlots: ['w', 'c', 'm', 'y'],
    baseFilamentId: 'w',
    baseThickness: 0.6,
    settings: KM,
    ...over,
  };
}

const BINS = [
  { id: 'bin_0', target: { r: 0.8, g: 0.3, b: 0.2 }, weight: 0.7 },
  { id: 'bin_1', target: { r: 0.2, g: 0.5, b: 0.8 }, weight: 0.3 },
];

describe('buildBatchRequest', () => {
  it.each([
    ['kubelkaMunk', 'reflective', WHITE],
    ['kubelkaMunk', 'transmissive', WARM],
    ['beerLambert', 'reflective', WHITE],
    ['beerLambert', 'transmissive', WARM],
  ] as const)('carries %s / %s and the lamp in both modes', (model, viewingMode, illuminant) => {
    const settings: PrintSettings = { ...KM, model, viewingMode, illuminant };
    for (const pickFrom of [undefined, ['c', 'x']]) {
      const req = buildBatchRequest(inputs({ settings }), BINS, pickFrom);
      expect(req.settings).toMatchObject({ model, viewingMode, illuminant });
    }
  });

  it('copies bins, base, layer settings and weighting', () => {
    const settings: PrintSettings = {
      ...KM,
      base: { r: 0.9, g: 0.9, b: 0.85 },
      layerStep: 0.12,
      colorLayers: 5,
      reliefMm: 1.2,
    };
    const req = buildBatchRequest(inputs({ settings, baseThickness: 0.44 }), BINS);
    expect(req.settings).toMatchObject(settings);
    expect(req.baseThickness).toBe(0.44);
    expect(req.baseFilamentId).toBe('w');
    expect(req.weighting).toBe('weighted');
    expect(req.bins).toEqual(BINS);
  });

  it('forced mode: loaded slots plus the base, AMS copied as forceSlots', () => {
    const amsSlots = ['c', 'm', null, 'k'];
    const req = buildBatchRequest(inputs({ amsSlots }), BINS);
    expect(req.candidates.map((f) => f.id)).toEqual(['w', 'c', 'm', 'k']);
    expect(req.forceSlots).toEqual(amsSlots);
    expect(req.forceSlots).not.toBe(amsSlots);
  });

  it('pick mode: pickFrom plus the base, no forceSlots', () => {
    const req = buildBatchRequest(inputs(), BINS, ['x', 'c']);
    expect(req.candidates.map((f) => f.id)).toEqual(['w', 'c', 'x']);
    expect(req.forceSlots).toBeUndefined();
  });

  it('skips a base id that is not in the library', () => {
    const req = buildBatchRequest(inputs({ baseFilamentId: 'gone' }), BINS);
    expect(req.candidates.map((f) => f.id)).toEqual(['w', 'c', 'm', 'y']);
    expect(req.baseFilamentId).toBe('gone');
  });
});

describe('binTargets', () => {
  it('maps palette bins to solver bins', () => {
    const bins: PaletteBin[] = [
      { id: 'bin_0', color: { r: 0.1, g: 0.2, b: 0.3 }, hex: '#1a334d', weight: 0.25, pixelCount: 5 },
      { id: 'bin_1', color: { r: 0.9, g: 0.8, b: 0.7 }, hex: '#e6ccb3', weight: 0.75, pixelCount: 15 },
    ];
    expect(binTargets(bins)).toEqual([
      { id: 'bin_0', target: { r: 0.1, g: 0.2, b: 0.3 }, weight: 0.25 },
      { id: 'bin_1', target: { r: 0.9, g: 0.8, b: 0.7 }, weight: 0.75 },
    ]);
  });

  it('passes the surroundings on, unless one of the two was picked by hand', () => {
    const color = { r: 0, g: 0, b: 0 };
    const leaf: PaletteBin = { id: 'bin_0', color, hex: '#2a2c18', weight: 0.9, pixelCount: 18 };
    const gap: PaletteBin = { id: 'bin_1', color, hex: '#101412', weight: 0.1, pixelCount: 2, host: 'bin_0' };
    const own = { color, hex: '#ff0000' };
    expect(binTargets([leaf, gap])[1].host).toBe('bin_0');
    expect(binTargets([leaf, { ...gap, own }])[1]).not.toHaveProperty('host');
    expect(binTargets([{ ...leaf, own }, gap])[1]).not.toHaveProperty('host');
  });
});

describe('alignSlots', () => {
  it('keeps loaded filaments where they are', () => {
    expect(alignSlots(['w', 'c', 'm', 'k'], ['w', 'c', 'm', 'y'])).toEqual(['w', 'c', 'm', 'k']);
    expect(alignSlots(['k', 'm', 'c', 'w'], ['w', 'c', 'm', 'y'])).toEqual(['w', 'c', 'm', 'k']);
  });

  it('fills freed slots in picked order', () => {
    expect(alignSlots(['w', 'c', 'm', 'y'], ['c', 'm', 'y', 'k'])).toEqual(['c', 'm', 'y', 'w']);
    expect(alignSlots(['w', 'c', 'm', 'y'], ['x', 'c', null, 'k'])).toEqual(['w', 'c', 'm', 'y']);
  });

  it('works from an empty AMS and pads with null', () => {
    expect(alignSlots(['w', 'c', null, null], [null, null, null, null])).toEqual([
      'w',
      'c',
      null,
      null,
    ]);
  });

  it('drops duplicates and caps at the slot count', () => {
    const out = alignSlots(['a', 'a', 'b', 'c', 'd', 'e'], [null, null, null, null]);
    expect(out).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('solveKey', () => {
  const PAL: PaletteBin[] = [
    { id: 'bin_0', color: { r: 0.8, g: 0.3, b: 0.2 }, hex: '#cc4d33', weight: 0.7, pixelCount: 70 },
    { id: 'bin_1', color: { r: 0.2, g: 0.5, b: 0.8 }, hex: '#3380cc', weight: 0.3, pixelCount: 30 },
  ];
  const key = solveKey(inputs(), PAL);

  it('ignores bin weights and pixel counts', () => {
    const moved = PAL.map((b, i) => ({ ...b, weight: i ? 0.9 : 0.1, pixelCount: i ? 90 : 10 }));
    expect(solveKey(inputs(), moved)).toBe(key);
  });

  it('ignores what the solver never reads', () => {
    const lib = LIB.map((f) => (f.id === 'x' ? { ...f, td: 9 } : f));
    expect(solveKey(inputs({ filaments: lib }), PAL)).toBe(key);
    const capped: PrintSettings = { ...KM, addWhiteTop: true, whiteTopThickness: 0.8 };
    expect(solveKey(inputs({ settings: capped }), PAL)).toBe(key);
  });

  const cases: [string, BatchSolveInputs, PaletteBin[]][] = [
    ['bin hex', inputs(), PAL.map((b, i) => (i ? { ...b, hex: '#3380cd' } : b))],
    ['bin id', inputs(), PAL.map((b, i) => (i ? { ...b, id: 'bin_7' } : b))],
    ['bin surroundings', inputs(), PAL.map((b, i) => (i ? { ...b, host: 'bin_0' } : b))],
    ['bin count', inputs(), PAL.slice(0, 1)],
    ['AMS slots', inputs({ amsSlots: ['w', 'c', 'm', 'k'] }), PAL],
    ['AMS slot order', inputs({ amsSlots: ['c', 'w', 'm', 'y'] }), PAL],
    ['base filament', inputs({ baseFilamentId: 'k' }), PAL],
    ['base thickness', inputs({ baseThickness: 0.44 }), PAL],
    ['model', inputs({ settings: { ...KM, model: 'beerLambert' } }), PAL],
    ['viewing mode', inputs({ settings: { ...KM, viewingMode: 'transmissive' } }), PAL],
    ['illuminant', inputs({ settings: { ...KM, illuminant: WARM } }), PAL],
    ['base color', inputs({ settings: { ...KM, base: { r: 0.9, g: 0.9, b: 0.9 } } }), PAL],
    ['layer step', inputs({ settings: { ...KM, layerStep: 0.12 } }), PAL],
    ['color layers', inputs({ settings: { ...KM, colorLayers: 5 } }), PAL],
    ['relief', inputs({ settings: { ...KM, reliefMm: 0.8 } }), PAL],
    ['print side', inputs({ settings: { ...KM, printFlipped: true } }), PAL],
    ['TD of a loaded filament', inputs({ filaments: LIB.map((f) => (f.id === 'c' ? { ...f, td: 3 } : f)) }), PAL],
  ];
  it.each(cases)('changes with the %s', (_, changed, bins) => {
    expect(solveKey(changed, bins)).not.toBe(key);
  });
});
