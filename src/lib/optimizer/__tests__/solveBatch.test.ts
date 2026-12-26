import { beforeAll, describe, expect, it } from 'vitest';
import { reweightBatch, solveBatch } from '../solveBatch';
import { solveRecipe } from '../solveRecipe';
import { buildBatchRequest, type BatchSolveInputs } from '../batchRequest';
import { withLitWhite } from '../stackTable';
import { composite, type Filament, type PrintSettings } from '../../color/mixing';
import type { BatchSolveResult } from '../../image/contract';
import { hexToRgb, rgbToLab, type RGB } from '../../color/conversion';
import { deltaE2000 } from '../../color/deltaE';
import { sameHue } from '../../color/hueCast';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';

const byId = new Map(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const WCMY = ['bambu-white', 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'];
const ALL = DEFAULT_FILAMENTS.map((f) => f.id);

const KM: PrintSettings = {
  base: hexToRgb('#eeeeee'),
  layerStep: 0.08,
  colorLayers: 6,
  model: 'kubelkaMunk',
  viewingMode: 'reflective',
};
const LAMP: PrintSettings = {
  ...KM,
  viewingMode: 'transmissive',
  illuminant: { r: 1, g: 0.78, b: 0.52 },
  printFlipped: true,
};

const bin = (id: string, hex: string, weight = 1) => ({ id, target: hexToRgb(hex), weight });
const SKIN_TEAL = [bin('bin_0', '#d99e80', 0.6), bin('bin_1', '#268c8c', 0.4)];
const GREYS = ['#f2f2f2', '#c0c0c0', '#909090', '#606060', '#303030'].map((h, i) => bin(`bin_${i}`, h));

function inputs(settings: PrintSettings = KM, over: Partial<BatchSolveInputs> = {}): BatchSolveInputs {
  return {
    filaments: DEFAULT_FILAMENTS,
    amsSlots: WCMY,
    baseFilamentId: 'bambu-white',
    baseThickness: settings.printFlipped ? 0.8 : 0.84,
    settings,
    ...over,
  };
}

const height = (r: { layers: { thickness: number }[] }) =>
  Math.round(r.layers.reduce((s, l) => s + l.thickness, 0) * 1e4) / 1e4;

describe('solveBatch', () => {
  it('matches the single-color solver up to the leveled base', () => {
    const target = hexToRgb('#4d80b3');
    const res = solveBatch(buildBatchRequest(inputs(), [{ id: 'only', target, weight: 1 }]));
    const single = solveRecipe({
      target,
      colors: WCMY.map((id) => byId.get(id)!),
      base: byId.get('bambu-white')!,
      baseThickness: 0.84,
      settings: KM,
    });
    expect(Math.abs(res.recipes[0].deltaE - single.deltaE)).toBeLessThan(0.5);
  });

  it.each([
    ['front light', KM],
    ['backlight', LAMP],
  ])('%s: predicted = composite(), deltaE = ΔE2000 of it', (_, settings) => {
    const from = inputs(settings);
    const res = solveBatch(buildBatchRequest(from, SKIN_TEAL));
    const shown = withLitWhite({ base: byId.get('bambu-white')!, baseMm: from.baseThickness, settings, level: true });
    res.recipes.forEach((r, i) => {
      expect(r.predicted).toEqual(composite(r.layers, byId, shown));
      expect(r.deltaE).toBe(deltaE2000(rgbToLab(r.predicted), rgbToLab(SKIN_TEAL[i].target)));
      expect(r.totalHeight).toBeCloseTo(height(r), 6);
    });
    expect(res.maxDeltaE).toBe(Math.max(...res.recipes.map((r) => r.deltaE)));
  });

  it('prints flat unless relief is on, then bright stands higher', () => {
    const flat = solveBatch(buildBatchRequest(inputs(), GREYS));
    expect(new Set(flat.recipes.map(height)).size).toBe(1);
    const relief = solveBatch(buildBatchRequest(inputs({ ...KM, reliefMm: 0.8 }), GREYS));
    const hs = relief.recipes.map(height);
    for (let i = 1; i < hs.length; i++) expect(hs[i]).toBeLessThan(hs[i - 1]);
    expect(hs[0] - hs[4]).toBeLessThanOrEqual(0.8 + 1e-9);
    const down = solveBatch(buildBatchRequest(inputs({ ...KM, printFlipped: true, reliefMm: 0.8 }), GREYS));
    expect(new Set(down.recipes.map(height)).size).toBe(1);
  });

  it('backlit, extra thickness buys darker darks', () => {
    const thin = solveBatch(buildBatchRequest(inputs(LAMP), GREYS));
    const thick = solveBatch(buildBatchRequest(inputs({ ...LAMP, reliefMm: 2 }), GREYS));
    expect(thick.meanDeltaE).toBeLessThan(thin.meanDeltaE);
    expect(height(thick.recipes[4])).toBeGreaterThan(height(thick.recipes[0]));
  });

  it.each([0.4, 0.8, 2])('backlit, white is the bare %f mm base with relief or without', (baseThickness) => {
    const lamp = { ...LAMP, illuminant: { r: 1, g: 1, b: 1 } };
    for (const reliefMm of [0, 2]) {
      const res = solveBatch(
        buildBatchRequest(inputs({ ...lamp, reliefMm }, { baseThickness }), [bin('bin_0', '#ffffff'), bin('bin_1', '#808080')]),
      );
      const [white, grey] = res.recipes;
      expect(white.layers).toHaveLength(1);
      expect(white.deltaE).toBeLessThan(0.1);
      expect(rgbToLab(grey.predicted).l).toBeLessThan(90);
    }
  });

  it('prints near black without a hue of its own', () => {
    const res = solveBatch(buildBatchRequest(inputs(), [bin('a', '#101412'), bin('b', '#141414')]));
    for (const r of res.recipes) {
      const { a, b } = rgbToLab(r.predicted);
      expect(Math.hypot(a, b)).toBeLessThan(12);
    }
  });

  it.each([
    ['#3e3f1a', '#1a1613'],
    ['#61631e', '#141713'],
    ['#555e3e', '#21262e'],
  ])('keeps a shadow distinct from %s when the spools cannot print a deeper green', (leaf, shadow) => {
    const bins = [bin('leaves', leaf), { ...bin('gap', shadow), host: 'leaves' }];
    const [leaves, gap] = solveBatch(buildBatchRequest(inputs(), bins)).recipes;
    const dark = rgbToLab(gap.predicted);
    expect(dark.l).toBeLessThan(rgbToLab(leaves.predicted).l - 3);
    expect(Math.hypot(dark.a, dark.b)).toBeLessThan(12);
    expect(gap.layers).not.toEqual(leaves.layers);
    expect(gap.totalHeight).toBeCloseTo(leaves.totalHeight);
    expect(composite(gap.layers, byId, KM)).toEqual(gap.predicted);
    expect(gap.deltaE).toBe(deltaE2000(dark, rgbToLab(hexToRgb(shadow))));
  });

  it.each([
    ['with black loaded', KM, ['bambu-white', 'bambu-black', 'bambu-cyan', 'bambu-yellow']],
    ['where it is a darker gray', KM, ['bambu-white', 'bambu-blue', 'bambu-red', 'bambu-yellow']],
    ['in front of a lamp', { ...LAMP, reliefMm: 2 }, WCMY],
  ])('a dark gap between leaves keeps its own stack %s', (_, settings, amsSlots) => {
    const solve = (host?: string) =>
      solveBatch(
        buildBatchRequest(inputs(settings, { amsSlots }), [bin('leaves', '#3e3f1a'), { ...bin('gap', '#1a1613'), host }]),
      ).recipes;
    const [leaves, gap] = solve('leaves');
    expect(gap.binId).toBe('gap');
    expect(gap.deltaE).toBe(deltaE2000(rgbToLab(gap.predicted), rgbToLab(hexToRgb('#1a1613'))));
    expect(gap.layers).toEqual(solve()[1].layers);
    expect(gap.layers).not.toEqual(leaves.layers);
  });

  it.each(['#98a174', '#8b9677', '#6ba466'])('a gap between sunlit %s leaves gets a darker green', (hex) => {
    const bins = [bin('leaves', hex), { ...bin('gap', '#1a1613'), host: 'leaves' }];
    const [leaves, gap] = solveBatch(buildBatchRequest(inputs(), bins)).recipes.map((r) => rgbToLab(r.predicted));
    expect(gap.l).toBeLessThan(leaves.l - 3);
    expect(sameHue(gap, rgbToLab(hexToRgb(hex)))).toBe(true);
  });

  it.each([
    ['#5c616b', 6, WCMY],
    ['#7a7d84', 4, ['bambu-white', 'bambu-blue', 'bambu-magenta', 'bambu-yellow']],
  ])('a gray %s gap between leaves prints dark green, not the closer blue', (hex, colorLayers, amsSlots) => {
    const solve = (host?: string) =>
      solveBatch(
        buildBatchRequest(inputs({ ...KM, colorLayers }, { amsSlots }), [bin('leaves', '#8b9677'), { ...bin('gap', hex), host }]),
      ).recipes.map((r) => ({ ...rgbToLab(r.predicted), deltaE: r.deltaE }));
    const own = solve()[1];
    expect(own.deltaE).toBeLessThan(8);
    expect(own.b).toBeLessThan(0);
    const [leaves, gap] = solve('leaves');
    expect(gap.l).toBeLessThan(leaves.l - 5);
    expect(sameHue(gap, rgbToLab(hexToRgb('#8b9677')))).toBe(true);
  });

  it('a gap that prints green anyway keeps its own stack', () => {
    const solve = (host?: string) =>
      solveBatch(buildBatchRequest(inputs(), [bin('leaves', '#8b9677'), { ...bin('gap', '#6a6f58'), host }])).recipes[1];
    expect(solve().deltaE).toBeLessThan(8);
    expect(solve('leaves').layers).toEqual(solve().layers);
  });

  it('solves a swatch like the single-color solver when it is not leveled', () => {
    for (const settings of [KM, { ...KM, reliefMm: 1.2 }, { ...LAMP, printFlipped: false, reliefMm: 2 }]) {
      for (const hex of ['#4d80b3', '#f2f2f2', '#7b2cbf']) {
        const target = hexToRgb(hex);
        const from = inputs(settings, { baseThickness: 0.84 });
        const [swatch] = solveBatch(buildBatchRequest(from, [{ id: 'target', target, weight: 1 }]), undefined, {
          level: false,
        }).recipes;
        const single = solveRecipe({
          target,
          colors: WCMY.map((id) => byId.get(id)!),
          base: byId.get('bambu-white')!,
          baseThickness: 0.84,
          settings,
        });
        expect(swatch.layers).toEqual(single.layers);
        expect(swatch.deltaE).toBe(single.deltaE);
      }
    }
  });

  it('keeps the AMS as loaded, gaps included', () => {
    const slots = ['bambu-cyan', null, 'bambu-white', 'gone'];
    const res = solveBatch(buildBatchRequest(inputs(KM, { amsSlots: slots }), SKIN_TEAL));
    expect(res.amsSlots).toEqual(['bambu-cyan', null, 'bambu-white', null]);
  });

  it('slot order and duplicate slots do not change a recipe', () => {
    const run = (amsSlots: string[]) =>
      solveBatch(buildBatchRequest(inputs(KM, { amsSlots }), SKIN_TEAL)).recipes;
    const a = run(['bambu-cyan', 'bambu-magenta', 'bambu-yellow', 'bambu-white']);
    expect(run(['bambu-white', 'bambu-yellow', 'bambu-magenta', 'bambu-cyan'])).toEqual(a);
    expect(run(['bambu-cyan', 'bambu-cyan', 'bambu-white'])).toEqual(run(['bambu-white', 'bambu-cyan']));
  });

  it('weighs the mean by bin weight only when asked', () => {
    const req = buildBatchRequest(inputs(), SKIN_TEAL);
    const [a, b] = solveBatch(req).recipes.map((r) => r.deltaE);
    expect(solveBatch(req).meanDeltaE).toBeCloseTo(0.6 * a + 0.4 * b, 9);
    expect(solveBatch({ ...req, weighting: 'equal' }).meanDeltaE).toBeCloseTo((a + b) / 2, 9);
  });

  it('answers an empty image with an empty batch', () => {
    const res = solveBatch(buildBatchRequest(inputs(), []));
    expect(res.recipes).toEqual([]);
    expect(res.meanDeltaE).toBe(0);
    expect(res.maxDeltaE).toBe(0);
    expect(res.amsSlots).toEqual(WCMY);
  });

  it.skipIf(process.env.CI)('8 colors at 8 layers stay under the budget, tables not yet built', () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({
      id: `bin_${i}`,
      target: { r: (i % 2) * 0.8, g: ((i >> 1) % 2) * 0.7, b: (i >> 2) * 0.9 } satisfies RGB,
      weight: 1,
    }));
    const t0 = performance.now();
    solveBatch(buildBatchRequest(inputs({ ...KM, colorLayers: 8 }, { baseThickness: 0.92 }), eight));
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it.skipIf(process.env.CI)('64 colors stay far under the budget', () => {
    const many = Array.from({ length: 64 }, (_, i) => ({
      id: `bin_${i}`,
      target: { r: (i % 4) / 3, g: ((i >> 2) % 4) / 3, b: (i >> 4) / 3 } satisfies RGB,
      weight: 1,
    }));
    const t0 = performance.now();
    solveBatch(buildBatchRequest(inputs(), many));
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe('solveBatch: picking the AMS', () => {
  it('finds the best palette of all, base included', () => {
    const bins = [bin('a', '#c12e1f'), bin('b', '#1f7a3a'), bin('c', '#f0f0f0')];
    const res = solveBatch(buildBatchRequest(inputs(), bins, ALL));
    expect(res.amsSlots).toContain('bambu-white');
    let best = Infinity;
    const rest = ALL.filter((id) => id !== 'bambu-white');
    for (const a of rest)
      for (const b of rest)
        for (const c of rest) {
          if (!(a < b && b < c)) continue;
          const amsSlots = ['bambu-white', a, b, c];
          best = Math.min(best, solveBatch(buildBatchRequest(inputs(KM, { amsSlots }), bins)).meanDeltaE);
        }
    expect(res.meanDeltaE).toBeLessThan(best + 0.15);
  });

  it('only prints what it picked', () => {
    const res = solveBatch(buildBatchRequest(inputs(), SKIN_TEAL, ALL));
    const loaded = new Set(res.amsSlots);
    for (const r of res.recipes) for (const l of r.layers) expect(loaded.has(l.filamentId)).toBe(true);
  });

  it('searches a library too big to try every palette', () => {
    const plain = (id: string, color: RGB): Filament => ({ id, name: id, brand: '', color, td: 1, hex: '#000000' });
    const greys = Array.from({ length: 38 }, (_, i) => {
      const v = 0.05 + (0.9 * i) / 37;
      return plain(`grey${i}`, { r: v, g: v, b: v });
    });
    const filaments = [
      ...greys,
      plain('reddish', { r: 0.85, g: 0.15, b: 0.15 }),
      plain('greenish', { r: 0.15, g: 0.85, b: 0.2 }),
    ];
    const res = solveBatch(
      buildBatchRequest(
        inputs(KM, { filaments, baseFilamentId: null, baseThickness: 0 }),
        [bin('red', '#cc3333'), bin('green', '#33cc4d')],
        filaments.map((f) => f.id),
      ),
    );
    expect(res.amsSlots).toContain('reddish');
    expect(res.amsSlots).toContain('greenish');
  });
});

describe('reweightBatch', () => {
  let solved: BatchSolveResult;
  beforeAll(() => {
    solved = solveBatch(buildBatchRequest(inputs(), SKIN_TEAL));
  });

  it('same weights give the same mean', () => {
    expect(reweightBatch(solved, SKIN_TEAL)!.meanDeltaE).toBeCloseTo(solved.meanDeltaE, 12);
  });

  it('new weights move only the mean', () => {
    const out = reweightBatch(solved, SKIN_TEAL.map((b, i) => ({ ...b, weight: i ? 0.9 : 0.1 })))!;
    const [a, b] = solved.recipes.map((r) => r.deltaE);
    expect(out.meanDeltaE).toBeCloseTo(0.1 * a + 0.9 * b, 12);
    expect(out.recipes).toBe(solved.recipes);
    expect(out.maxDeltaE).toBe(solved.maxDeltaE);
  });

  it('clamps negative weights and returns 0 when nothing weighs', () => {
    const out = reweightBatch(solved, SKIN_TEAL.map((b, i) => ({ ...b, weight: i ? 2 : -1 })))!;
    expect(out.meanDeltaE).toBeCloseTo(solved.recipes[1].deltaE, 12);
    expect(reweightBatch(solved, SKIN_TEAL.map((b) => ({ ...b, weight: 0 })))!.meanDeltaE).toBe(0);
  });

  it('is null when recipes and bins do not line up', () => {
    expect(reweightBatch(solved, SKIN_TEAL.slice(0, 1))).toBeNull();
    expect(reweightBatch(solved, [...SKIN_TEAL].reverse())).toBeNull();
    expect(reweightBatch(solved, [...SKIN_TEAL, { id: 'bin_2', weight: 0.1 }])).toBeNull();
  });
});
