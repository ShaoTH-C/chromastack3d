import { describe, expect, it } from 'vitest';
import type { Filament, Layer, PrintSettings } from '../../color/mixing';
import type { Material } from '../../slicer';
import {
  capThickness,
  extruderFor,
  isOffGridIssue,
  isOnLayerGrid,
  planPrint,
  printMinutes,
  printedColumn,
  snapBaseThickness,
  snapCapThickness,
  seamsFromHeightMap,
  stacksFromHeightMap,
  type PlanInput,
} from '../printPlan';
import { makeHeightMap } from './meshProbe';

describe('base grid helpers', () => {
  it('snaps to first layer + k·step', () => {
    expect(snapBaseThickness(0.6, 0.08)).toBe(0.6);
    expect(snapBaseThickness(0.5, 0.08)).toBe(0.52);
    expect(snapBaseThickness(0.05, 0.08)).toBe(0.2);
    expect(snapBaseThickness(1, 0.12)).toBe(1.04);
  });

  it('accepts z on the grid only', () => {
    expect(isOnLayerGrid(0, 0.08)).toBe(true);
    expect(isOnLayerGrid(0.2, 0.08)).toBe(true);
    expect(isOnLayerGrid(0.68, 0.08)).toBe(true);
    expect(isOnLayerGrid(0.64, 0.08)).toBe(false);
    expect(isOnLayerGrid(0.1, 0.08)).toBe(false);
  });
});

function fil(id: string, hex: string): Filament {
  const n = parseInt(hex.slice(1), 16);
  return {
    id,
    name: id,
    brand: 'test',
    color: { r: (n >> 16) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 },
    td: 1,
    hex,
  };
}

const FILAMENTS = new Map<string, Filament>(
  [
    fil('W', '#ffffff'),
    fil('C', '#0086d6'),
    fil('M', '#ec008c'),
    fil('Y', '#f4ee2a'),
    fil('K', '#000000'),
    fil('ivory', '#f6f4ec'),
    fil('beige', '#d9c3a0'),
  ].map((f) => [f.id, f]),
);

const SETTINGS: PrintSettings = {
  base: { r: 1, g: 1, b: 1 },
  layerStep: 0.08,
};

const L = (filamentId: string, thickness: number): Layer => ({ filamentId, thickness });

function plan(over: Omit<Partial<PlanInput>, 'settings'> & { settings?: Partial<PrintSettings> } = {}) {
  return planPrint({
    stacks: [
      { layers: [L('W', 0.6), L('C', 0.16), L('M', 0.08)], cells: 10 },
      { layers: [L('W', 0.6), L('Y', 0.24)], cells: 5 },
    ],
    amsSlots: ['W', 'C', 'M', 'Y'],
    baseFilamentId: 'W',
    filaments: FILAMENTS,
    ...over,
    settings: { ...SETTINGS, ...over.settings },
  });
}

const offGrid = (p: ReturnType<typeof plan>) => p.issues.filter(isOffGridIssue);

describe('planPrint extruders', () => {
  it('maps AMS slot i to extruder i+1 and lists only used filaments', () => {
    const p = plan({ amsSlots: ['W', 'C', 'M', 'Y'] });
    expect(p.extruderOf).toEqual({ W: 1, C: 2, M: 3, Y: 4 });
    expect(p.extruders).toEqual([
      { extruder: 1, filamentId: 'W', inAms: true, roles: ['base'] },
      { extruder: 2, filamentId: 'C', inAms: true, roles: ['color'] },
      { extruder: 3, filamentId: 'M', inAms: true, roles: ['color'] },
      { extruder: 4, filamentId: 'Y', inAms: true, roles: ['color'] },
    ]);
    expect(p.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('puts a base outside the AMS on extruder 5 with an error', () => {
    const p = plan({ amsSlots: ['C', 'M', 'Y', 'K'] });
    expect(p.extruderOf.W).toBe(5);
    expect(p.extruders.find((e) => e.filamentId === 'W')).toMatchObject({ extruder: 5, inAms: false });
    expect(p.issues).toContainEqual({ code: 'filamentNotInAms', severity: 'error', filamentId: 'W', extruder: 5 });
  });

  it('numbers base, then cap, then colours outside the AMS from 5', () => {
    const p = plan({
      amsSlots: ['C', null, null, null],
      baseFilamentId: 'W',
      stacks: [{ layers: [L('W', 0.6), L('M', 0.08), L('C', 0.16), L('Y', 0.08)], cells: 1 }],
    });
    expect([p.extruderOf.W, p.extruderOf.M, p.extruderOf.Y]).toEqual([5, 6, 7]);
    expect(p.issues.filter((i) => i.code === 'filamentNotInAms').map((i) => i.extruder)).toEqual([5, 6, 7]);
  });

  it('never gives two filaments one extruder', () => {
    const cases: Omit<Partial<PlanInput>, 'settings'>[] = [
      { amsSlots: ['W', 'W', 'C', null] },
      { amsSlots: ['C', 'M', 'Y', 'K'] },
      { amsSlots: [null, null, null, null] },
      { amsSlots: ['C', 'M', 'Y', 'K', 'W', null] },
      { amsSlots: ['K', 'C'], baseFilamentId: 'ivory' },
    ];
    for (const c of cases) {
      for (const addWhiteTop of [false, true]) {
        const p = plan({ ...c, settings: { addWhiteTop } });
        const used = p.extruders.map((e) => e.extruder);
        expect(new Set(used).size).toBe(used.length);
        for (const e of p.extruders) expect(p.extruderOf[e.filamentId]).toBe(e.extruder);
      }
    }
  });

  it('extruderFor refuses a filament the plan never saw', () => {
    expect(extruderFor(plan(), 'C')).toBe(2);
    expect(() => extruderFor(plan(), 'K')).toThrow(/no extruder/);
  });
});

describe('planPrint white cap', () => {
  it('uses a white base for the cap, on its own extruder', () => {
    const p = plan({ amsSlots: ['C', 'M', 'W', 'Y'], settings: { addWhiteTop: true } });
    expect(p.capFilamentId).toBe('W');
    expect(p.extruders.find((e) => e.filamentId === 'W')).toMatchObject({ extruder: 3, roles: ['base', 'cap'] });
  });

  it('falls back to the whitest AMS filament when the base is not white', () => {
    const p = plan({
      amsSlots: ['C', 'ivory', 'W', 'Y'],
      baseFilamentId: 'Y',
      stacks: [{ layers: [L('Y', 0.6), L('C', 0.16)], cells: 1 }],
      settings: { addWhiteTop: true },
    });
    expect(p.capFilamentId).toBe('W');
    expect(p.extruderOf.W).toBe(3);
  });

  it('accepts an off-white but not beige', () => {
    expect(plan({ amsSlots: ['C', 'ivory', 'M', 'Y'], baseFilamentId: null, settings: { addWhiteTop: true } }).capFilamentId).toBe('ivory');
    const p = plan({ amsSlots: ['C', 'beige', 'M', 'Y'], baseFilamentId: null, settings: { addWhiteTop: true } });
    expect(p.capFilamentId).toBeNull();
    expect(p.issues).toContainEqual({ code: 'whiteCapNoWhite', severity: 'error' });
  });

  it('puts a white base outside the AMS on 5 for both roles', () => {
    const p = plan({ amsSlots: ['C', 'M', 'Y', 'K'], settings: { addWhiteTop: true } });
    expect(p.capFilamentId).toBe('W');
    expect(p.extruders.find((e) => e.filamentId === 'W')).toEqual({
      extruder: 5, filamentId: 'W', inAms: false, roles: ['base', 'cap'],
    });
  });

  it('has no cap without addWhiteTop', () => {
    expect(plan().capFilamentId).toBeNull();
  });

  it('warns when the cap would cover the picture', () => {
    const covers = (printFlipped: boolean) =>
      plan({ settings: { addWhiteTop: true, printFlipped } }).issues.some((i) => i.code === 'capOnViewFace');
    expect(covers(false)).toBe(true);
    expect(covers(true)).toBe(false);
  });

  it('counts the cap in maxHeight', () => {
    expect(plan().maxHeight).toBeCloseTo(0.84, 6);
    expect(plan({ settings: { addWhiteTop: true, whiteTopThickness: 0.4 } }).maxHeight).toBeCloseTo(1.24, 6);
  });
});

describe('print time', () => {
  // [cm³, metres of seam, swaps, minutes] from Studio 02.06
  it.each([
    [1.66, 0, 3, 22.6],
    [49.22, 0, 3, 178.5],
    [8.56, 4.32, 12, 80.1],
    [5.57, 1.6, 13, 63.8],
    [8.86, 2.88, 17, 90.3],
    [8.67, 4.21, 15, 84.7],
    [7.32, 5.23, 13, 78.9],
    [3.67, 7.64, 18, 79.9],
    [10.2, 14.38, 18, 116.6],
    [22.97, 22.9, 18, 176.7],
    [9.27, 13.94, 28, 139.8],
    [10.44, 43.05, 17, 163.4],
  ])('%f cm³, %f m of seam, %i swaps', (cm3, seamM, swaps, minutes) => {
    expect(Math.abs(printMinutes(cm3, 0.08, swaps, seamM) / minutes - 1)).toBeLessThan(0.05);
  });

  // [nozzle, layer, cm³, metres of seam, swaps, minutes]
  it.each([
    [0.2, 0.08, 1.63, 0, 3, 45.7],
    [0.2, 0.08, 8.42, 4.32, 12, 176.5],
    [0.2, 0.08, 5.55, 11.17, 18, 205.2],
    [0.6, 0.12, 1.43, 0, 2, 14.2],
    [0.6, 0.12, 9.52, 4.32, 12, 55.9],
    [0.6, 0.12, 6.41, 6.5, 18, 64.9],
    [0.6, 0.12, 9.71, 20.28, 18, 83.7],
    [0.8, 0.16, 1.71, 0, 2, 12.9],
    [0.8, 0.16, 11.59, 4.32, 12, 50],
    [0.8, 0.16, 7.86, 5.12, 18, 57.6],
  ])('%f mm nozzle, %f mm layers, %f cm³', (nozzle, layerMm, cm3, seamM, swaps, minutes) => {
    const off = printMinutes(cm3, layerMm, swaps, seamM, nozzle) - minutes;
    expect(Math.abs(off)).toBeLessThan(Math.max(2.5, 0.06 * minutes));
  });

  it.each([
    [1.63, 0, 3, 71],
    [5.55, 11.17, 18, 309.2],
  ])('PETG through 0.2 mm, %f cm³', (cm3, seamM, swaps, minutes) => {
    const m = printMinutes(cm3, 0.08, swaps, seamM, 0.2, 'PETG');
    expect(Math.abs(m / minutes - 1)).toBeLessThan(0.05);
  });

  it('takes the material into account', () => {
    const at = (nozzle: number, material: Material) =>
      plan({ cellMm2: 100, material, settings: { nozzle, layerStep: 0.08 } });
    expect(at(0.4, 'PETG').minutes).toBe(at(0.4, 'PLA').minutes);
    expect(at(0.2, 'PETG').minutes).toBeGreaterThan(at(0.2, 'PLA').minutes! * 1.3);
    expect(at(0.2, 'PETG').purgeMinutes).toBeGreaterThan(at(0.2, 'PLA').purgeMinutes);
  });

  it('is only known with the size of a cell', () => {
    expect(plan().minutes).toBeUndefined();
    const p = plan({ cellMm2: 100 });
    expect(p.minutes).toBeCloseTo(printMinutes(1.26, 0.08, p.toolChanges), 6);
  });
});

describe('planPrint slicer settings', () => {
  it('pins layer height to layerStep, a 0.2 first layer and solid infill', () => {
    for (const layerStep of [0.08, 0.12, 0.16]) {
      const p = plan({ settings: { layerStep } });
      expect(p.layerHeight).toBe(layerStep);
      expect(p.firstLayerHeight).toBe(0.2);
      expect(p.sparseInfillPercent).toBe(100);
    }
  });
});

describe('planPrint offLayerGrid', () => {
  it('is quiet for a recipe on the 0.2 + k·0.08 grid', () => {
    expect(offGrid(plan())).toEqual([]);
  });

  it('warns when layerStep is below the nozzle minimum', () => {
    const p = plan({
      stacks: [{ layers: [L('W', 0.6), L('C', 0.16)], cells: 1 }],
      settings: { layerStep: 0.04 },
    });
    expect(offGrid(p)).toEqual([{ code: 'offLayerGrid', severity: 'warn', cause: 'layerStep' }]);
  });

  it('warns when the base is not 0.2 + k·layerStep', () => {
    const p = plan({ stacks: [{ layers: [L('W', 0.5), L('C', 0.16)], cells: 7 }] });
    expect(offGrid(p)).toEqual([
      { code: 'offLayerGrid', severity: 'warn', cause: 'base', filamentId: 'W', extruder: 1, count: 7 },
    ]);
  });

  it('warns when a colour band is not a multiple of layerStep', () => {
    const p = plan({
      stacks: [
        { layers: [L('W', 0.6), L('C', 0.12), L('M', 0.08)], cells: 3 },
        { layers: [L('W', 0.6), L('Y', 0.16)], cells: 4 },
      ],
    });
    expect(offGrid(p)).toEqual([{ code: 'offLayerGrid', severity: 'warn', cause: 'band', count: 3 }]);
  });

  it('face down, a first band under half the first layer never prints, a thicker one swells', () => {
    const face = (mm: number) =>
      offGrid(
        plan({
          stacks: [{ layers: [L('W', 0.64), L('C', 0.16), L('M', mm)], cells: 2 }],
          settings: { printFlipped: true },
        }),
      );
    const issue = { code: 'offLayerGrid', cause: 'firstBand', filamentId: 'M', extruder: 3, count: 2 };
    expect(face(0.08)).toContainEqual({ ...issue, severity: 'error' });
    expect(face(0.16)).toContainEqual({ ...issue, severity: 'warn' });
    expect(face(0.2)).toEqual([]);
  });

  it('face down, a base printed alone may end anywhere on its back', () => {
    const p = plan({ stacks: [{ layers: [L('W', 0.8)], cells: 2 }], settings: { printFlipped: true } });
    expect(offGrid(p)).toEqual([]);
  });
});

describe('planPrint purge estimate', () => {
  it('finds the fewest swaps layer by layer', () => {
    // W→M→C | C→M | M
    const p = plan({
      stacks: [
        { layers: [L('W', 0.6), L('C', 0.16)], cells: 1 },
        { layers: [L('W', 0.6), L('M', 0.24)], cells: 1 },
      ],
    });
    expect(p.toolChanges).toBe(3);
    expect(p.purgeGrams).toBeCloseTo(3 * 0.55, 9);
    expect(p.purgeMinutes).toBeCloseTo(4.5, 9);
  });

  it('counts one swap per band change for a swatch', () => {
    const p = plan({ stacks: [{ layers: [L('W', 0.6), L('C', 0.16), L('M', 0.24), L('Y', 0.08)], cells: 1 }] });
    expect(p.toolChanges).toBe(3);
  });

  it('includes the cap, merged with a white top band', () => {
    const p = plan({
      stacks: [{ layers: [L('W', 0.6), L('C', 0.16)], cells: 1 }],
      settings: { printFlipped: true, addWhiteTop: true },
    });
    expect(p.toolChanges).toBe(1);
  });

  it('is deterministic and ignores stack order', () => {
    const stacks = [
      { layers: [L('W', 0.6), L('C', 0.16), L('M', 0.08)], cells: 3 },
      { layers: [L('W', 0.6), L('Y', 0.24), L('C', 0.08)], cells: 2 },
      { layers: [L('W', 0.6), L('M', 0.32)], cells: 9 },
    ];
    const a = plan({ stacks });
    expect(plan({ stacks })).toEqual(a);
    expect(plan({ stacks: [...stacks].reverse() }).toolChanges).toBe(a.toolChanges);
  });
});

describe('planPrint columns', () => {
  it('flags empty stacks as emptyColumns and skips zero-cell stacks', () => {
    const p = plan({
      stacks: [
        { layers: [L('W', 0.6), L('C', 0.16)], cells: 4 },
        { layers: [], cells: 6 },
        { layers: [L('K', 0.6)], cells: 0 },
      ],
    });
    expect(p.issues).toContainEqual({ code: 'emptyColumns', severity: 'warn', count: 6 });
    expect(p.extruderOf.K).toBeUndefined();
  });

  it('printedColumn reverses when flipped and caps non-empty columns only', () => {
    const layers = [L('W', 0.6), L('C', 0.16), L('M', 0.08)];
    expect(printedColumn(layers, { baseFilamentId: 'W', printFlipped: true, capFilamentId: 'W', capMm: 0.4 })).toEqual([
      { filamentId: 'M', role: 'color', zLow: 0, zHigh: 0.08 },
      { filamentId: 'C', role: 'color', zLow: 0.08, zHigh: 0.24 },
      { filamentId: 'W', role: 'base', zLow: 0.24, zHigh: 0.84 },
      { filamentId: 'W', role: 'cap', zLow: 0.84, zHigh: 1.24 },
    ]);
    expect(printedColumn([], { baseFilamentId: 'W', capFilamentId: 'W', capMm: 0.4 })).toEqual([]);
  });

  it('capThickness is 0 without addWhiteTop and defaults to 0.4', () => {
    expect(capThickness({ addWhiteTop: false, whiteTopThickness: 0.8 })).toBe(0);
    expect(capThickness({ addWhiteTop: true })).toBe(0.4);
    expect(capThickness({ addWhiteTop: true, whiteTopThickness: 0.8 })).toBe(0.8);
    expect(capThickness({ addWhiteTop: true, whiteTopThickness: -1 })).toBe(0);
  });

  it('stacksFromHeightMap counts unmasked cells per bin', () => {
    const hm = makeHeightMap(3, 2, [0, 1, 1, 2, 2, 2], [[L('W', 0.6)], [L('C', 0.6)], [L('M', 0.6)]], 1, [1, 0, 1, 1, 0, 1]);
    expect(stacksFromHeightMap(hm)).toEqual([
      { layers: [L('W', 0.6)], cells: 1 },
      { layers: [L('C', 0.6)], cells: 1 },
      { layers: [L('M', 0.6)], cells: 2 },
    ]);
  });

  it('seamsFromHeightMap measures the lines between the same stacks', () => {
    const hm = makeHeightMap(3, 2, [1, 3, 1, 1, 2, 3], [[], [L('C', 0.6)], [], [L('M', 0.6)]], 2, [1, 1, 1, 1, 0, 1]);
    expect(seamsFromHeightMap(hm)).toEqual([{ a: 0, b: 1, mm: expect.closeTo(3 * 2 * (Math.PI / 4), 9) }]);
  });
});

describe('snapping to the layer grid', () => {
  it('upright the base is 0.2 + k·step, face down k·step', () => {
    expect(snapBaseThickness(0.84, 0.08)).toBe(0.84);
    expect(snapBaseThickness(0.9, 0.08)).toBe(0.92);
    expect(snapBaseThickness(0, 0.08)).toBe(0.2);
    expect(snapBaseThickness(0.84, 0.08, true)).toBe(0.88);
    expect(snapBaseThickness(0.1, 0.08, true)).toBe(0.24);
    expect(snapBaseThickness(0.84, 0.2)).toBe(0.8);
  });

  it('starts from the first layer of the nozzle', () => {
    expect([0.1, 0.3, 0.4].map((first, i) => snapBaseThickness(0.84, [0.08, 0.12, 0.16][i], false, first))).toEqual([
      0.82, 0.78, 0.88,
    ]);
    expect(snapBaseThickness(0.1, 0.12, true, 0.3)).toBe(0.36);
    expect(isOnLayerGrid(0.78, 0.12, 0.3)).toBe(true);
    expect(isOnLayerGrid(0.84, 0.12, 0.3)).toBe(false);
  });

  it('flipping back and forth does not creep', () => {
    let mm = 0.6;
    for (let i = 0; i < 6; i++) mm = snapBaseThickness(snapBaseThickness(mm, 0.08, true), 0.08);
    expect(mm).toBe(0.6);
  });

  it('the cap is at least one layer', () => {
    expect(snapCapThickness(0.4, 0.08)).toBe(0.4);
    expect(snapCapThickness(0.4, 0.12)).toBe(0.36);
    expect(snapCapThickness(0, 0.16)).toBe(0.16);
  });
});
