import { describe, expect, it } from 'vitest';
import {
  buildStackTable,
  nearestStack,
  shortlistFor,
  withLitWhite,
  type StackInput,
  type StackTable,
} from '../stackTable';
import { composite, type PrintSettings } from '../../color/mixing';
import { labToRgb, rgbToLab, type LAB } from '../../color/conversion';
import { deltaE2000 } from '../../color/deltaE';
import { hueCast } from '../../color/hueCast';
import { columnOnGrid } from '../../export/printPlan';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { cardMm } from '../../calibration/card';
import { NOZZLES } from '../../slicer';

const byId = new Map(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const spool = (name: string) => byId.get(`bambu-${name}`)!;
const WCMY = ['white', 'cyan', 'magenta', 'yellow'].map(spool);

const KM: PrintSettings = {
  base: { r: 0.93, g: 0.93, b: 0.93 },
  layerStep: 0.08,
  colorLayers: 4,
  model: 'kubelkaMunk',
  viewingMode: 'reflective',
};

function input(over: Partial<StackInput> = {}, settings: Partial<PrintSettings> = {}): StackInput {
  return { colors: WCMY, base: spool('white'), baseMm: 0.84, settings: { ...KM, ...settings }, ...over };
}

let seed = 5;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

describe('buildStackTable', () => {
  it('holds every stack once: 4^N with the base loaded', () => {
    expect(buildStackTable(input()).size).toBe(256);
    expect(buildStackTable(input({}, { colorLayers: 6 })).size).toBe(4096);
    const t = buildStackTable(input({}, { colorLayers: 3 }));
    const seen = new Set(Array.from({ length: t.size }, (_, i) => JSON.stringify(t.layersOf(i))));
    expect(seen.size).toBe(64);
  });

  const physics: [string, Partial<PrintSettings>][] = [
    ['KM front', {}],
    ['KM back', { viewingMode: 'transmissive', illuminant: { r: 1, g: 0.85, b: 0.7 } }],
    ['BL front', { model: 'beerLambert' }],
    ['BL back', { model: 'beerLambert', viewingMode: 'transmissive' }],
    ['KM front, face down', { printFlipped: true }],
    ['0.2 mm layers', { layerStep: 0.2 }],
  ];
  it.each(physics)('shows the color composite() gives: %s', (_, settings) => {
    for (const level of [false, true]) {
      const o = input({ level }, settings);
      const t = buildStackTable(o);
      const shown = withLitWhite(o);
      for (let id = 0; id < t.size; id += 7) {
        const lab = rgbToLab(composite(t.layersOf(id), byId, shown));
        expect(Math.hypot(lab.l - t.l[id], lab.a - t.a[id], lab.b - t.b[id])).toBeLessThan(2e-3);
      }
    }
  });

  const setups: [string, Partial<StackInput>, Partial<PrintSettings>][] = [
    ['upright', {}, {}],
    ['face down', { baseMm: 0.8 }, { printFlipped: true }],
    ['no base', { base: null, baseMm: 0 }, {}],
    ['no base, face down', { base: null, baseMm: 0 }, { printFlipped: true }],
    ['0.12 mm layers', { baseMm: 0.8 }, { layerStep: 0.12 }],
    ...NOZZLES.flatMap((nozzle): typeof setups => {
      const { baseMm, layerMm: layerStep } = cardMm(nozzle);
      return [
        [`${nozzle} nozzle`, { baseMm }, { nozzle, layerStep }],
        [`${nozzle} nozzle, no base`, { base: null, baseMm: 0 }, { nozzle, layerStep }],
        [`${nozzle} nozzle, face down`, { baseMm: 5 * layerStep }, { nozzle, layerStep, printFlipped: true }],
      ];
    }),
  ];
  it.each(setups)('every stack prints as designed: %s', (_, over, settings) => {
    for (const level of [false, true]) {
      const o = input({ level, ...over }, settings);
      const t = buildStackTable(o);
      const heights = new Set<string>();
      for (let id = 0; id < t.size; id++) {
        const layers = t.layersOf(id);
        const column = { baseFilamentId: o.base?.id ?? null, printFlipped: o.settings.printFlipped };
        expect(columnOnGrid(layers, column, o.settings.layerStep, o.settings.nozzle)).toBe(true);
        layers.forEach((l, i) => expect(l.filamentId).not.toBe(layers[i - 1]?.filamentId));
        heights.add(layers.reduce((s, l) => s + l.thickness, 0).toFixed(4));
      }
      if (level) expect(heights.size).toBe(1);
    }
  });

  it('leaves the base alone when nothing else is loaded', () => {
    const t = buildStackTable(input({ colors: [spool('white')] }));
    expect(t.size).toBe(1);
    expect(t.layersOf(0)).toEqual([{ filamentId: 'bambu-white', thickness: 0.84 }]);
  });

  it('rounds a bare base printed face down up, at every thickness', () => {
    for (let k = 3; k <= 20; k++) {
      const t = buildStackTable(input({ colors: [], baseMm: k * 0.08 }, { printFlipped: true }));
      expect(t.layersOf(0)[0].thickness).toBeCloseTo(k * 0.08 + 0.04, 9);
    }
  });

  it('is empty-handed without spools and without a base', () => {
    const t = buildStackTable(input({ colors: [], base: null, baseMm: 0 }));
    expect(t.layersOf(nearestStack(t, { l: 50, a: 0, b: 0 }).id)).toEqual([]);
  });
});

describe('withLitWhite', () => {
  const LAMP: PrintSettings = { ...KM, colorLayers: 6, viewingMode: 'transmissive' };
  const white = spool('white');

  it('leaves front-lit settings alone', () => {
    const o = input();
    expect(withLitWhite(o)).toBe(o.settings);
  });

  it('is the bare base of a swatch and the leveled one of an image', () => {
    const of = (over: Partial<StackInput>, settings: Partial<PrintSettings> = {}) =>
      withLitWhite(input(over, { ...LAMP, ...settings })).litWhite!;
    expect(of({})).toEqual({ filamentId: 'bambu-white', mm: 0.84 });
    expect(of({ level: true }).mm).toBeCloseTo(0.84 + 6 * 0.08, 9);
    // face down the bare base also stands in for the 0.2 mm first layer
    expect(of({ level: true, baseMm: 0.88 }, { printFlipped: true }).mm).toBeCloseTo(1.48, 9);
    expect(of({ base: null, baseMm: 0 })).toEqual({ filamentId: null, mm: 0 });
  });

  it('keeps a white that is already set', () => {
    const litWhite = { filamentId: 'bambu-white', mm: 1 };
    expect(withLitWhite(input({ level: true }, { ...LAMP, litWhite })).litWhite).toBe(litWhite);
  });

  it.each([0.4, 0.84, 2])('makes the bare base of a %f mm table the lamp itself', (baseMm) => {
    for (const level of [false, true]) {
      const t = buildStackTable(input({ baseMm, level }, LAMP));
      expect(Math.hypot(t.l[0] - 100, t.a[0], t.b[0])).toBeLessThan(0.01);
    }
  });

  it('gives a swatch and an image the same color for the same column', () => {
    const image = withLitWhite(input({ level: true }, LAMP));
    const swatch = withLitWhite(input({ baseMm: image.litWhite!.mm }, LAMP));
    expect(swatch.litWhite).toEqual(image.litWhite);
    const column = [
      { filamentId: white.id, thickness: 1 },
      { filamentId: 'bambu-cyan', thickness: 0.16 },
      { filamentId: 'bambu-magenta', thickness: 0.16 },
    ];
    expect(composite(column, byId, swatch)).toEqual(composite(column, byId, image));
  });

  it('leaves relief out of the white', () => {
    const flat = buildStackTable(input({ level: true }, LAMP));
    const lit = withLitWhite(input({ level: true }, LAMP));
    const raised = buildStackTable(input({ level: true, baseMm: 0.84 + 0.8 }, lit));
    expect(raised.l[0]).toBeLessThan(flat.l[0] - 5);
  });
});

function fullScan(t: StackTable, target: LAB): number {
  const cast = hueCast(target);
  let best = Infinity;
  for (let id = 0; id < t.size; id++) {
    const [l, a, b] = [t.l[id], t.a[id], t.b[id]];
    const d = deltaE2000({ l, a, b }, target) + cast(l, a, b) + t.penalty[id];
    if (d < best) best = d;
  }
  return best;
}

function targets(seedFrom: number, plain: number, blues: number): LAB[] {
  let s = seedFrom;
  const next = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out: LAB[] = [];
  for (let i = 0; i < plain; i++) out.push(rgbToLab({ r: next(), g: next(), b: next() }));
  // blue to violet, where CIEDE2000 turns its hue axis
  for (let i = 0; i < blues; i++) {
    const h = ((250 + 60 * next()) * Math.PI) / 180;
    const c = 25 + 60 * next();
    out.push(rgbToLab(labToRgb({ l: 25 + 50 * next(), a: c * Math.cos(h), b: c * Math.sin(h) })));
  }
  return out;
}

describe('nearestStack', () => {
  it('ranks more stacks the bigger the table', () => {
    expect(shortlistFor(256)).toBe(24);
    expect(shortlistFor(4096)).toBe(77);
    expect(shortlistFor(65536)).toBe(488);
  });

  it('is the full scan when the shortlist takes every stack', () => {
    const t = buildStackTable(input({ level: true }));
    for (const target of targets(11, 20, 10)) {
      expect(nearestStack(t, target, t.size).score).toBeCloseTo(fullScan(t, target), 12);
    }
  });

  it.each([
    [6, 60, 24],
    [8, 6, 8],
  ])('finds what a full scan finds at %i layers', (colorLayers, plain, blues) => {
    const t = buildStackTable(input({ level: true }, { colorLayers }));
    const all = targets(7, plain, blues);
    let missed = 0;
    let worst = 0;
    for (const target of all) {
      const loss = nearestStack(t, target).score - fullScan(t, target);
      worst = Math.max(worst, loss);
      if (loss > 1e-9) missed++;
    }
    expect(worst).toBeLessThan(0.3);
    expect(missed / all.length).toBeLessThanOrEqual(0.1);
  });

  it('misses the best stack of a random color at most twice in 60', () => {
    const t = buildStackTable(input({ level: true }, { colorLayers: 5 }));
    let missed = 0;
    for (let i = 0; i < 60; i++) {
      const target = rgbToLab({ r: rnd(), g: rnd(), b: rnd() });
      const loss = nearestStack(t, target).score - fullScan(t, target);
      expect(loss).toBeLessThan(0.3);
      if (loss > 1e-9) missed++;
    }
    expect(missed).toBeLessThanOrEqual(2);
  });

  it('takes the simpler of two equal stacks', () => {
    const t = buildStackTable(input());
    const white = { l: t.l[0], a: t.a[0], b: t.b[0] };
    expect(t.layersOf(nearestStack(t, white).id)).toEqual([{ filamentId: 'bambu-white', thickness: 0.84 }]);
  });
});
