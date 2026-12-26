import { describe, expect, it } from 'vitest';
import { solveRecipe, type SolveOptions } from '../solveRecipe';
import { composite, type Layer, type PrintSettings } from '../../color/mixing';
import { hexToRgb, rgbToLab, type RGB } from '../../color/conversion';
import { deltaE2000 } from '../../color/deltaE';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';

const byId = new Map(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const spools = (...names: string[]) => names.map((n) => byId.get(`bambu-${n}`)!);
const WHITE = 'bambu-white';

const SETTINGS: PrintSettings = {
  base: hexToRgb('#eeeeee'),
  layerStep: 0.08,
  colorLayers: 6,
  model: 'kubelkaMunk',
};

function opts(target: RGB, over: Partial<SolveOptions> = {}): SolveOptions {
  return {
    target,
    colors: spools('white', 'cyan', 'magenta', 'yellow'),
    base: byId.get(WHITE)!,
    baseThickness: 0.84,
    settings: SETTINGS,
    ...over,
  };
}

const colorMm = (layers: Layer[]) => layers.slice(1).reduce((s, l) => s + l.thickness, 0);

describe('solveRecipe', () => {
  it('prints white as the bare base', () => {
    const res = solveRecipe(opts({ r: 1, g: 1, b: 1 }));
    expect(res.layers).toEqual([{ filamentId: WHITE, thickness: 0.84 }]);
    expect(res.deltaE).toBeLessThan(4);
  });

  it('finds stacks it can print, whatever their order', () => {
    const stacks = [
      ['cyan', 'cyan', 'magenta', 'white', 'yellow'],
      ['yellow', 'magenta', 'magenta', 'cyan', 'cyan', 'cyan'],
      ['magenta', 'white', 'white', 'cyan', 'white', 'yellow'],
      ['cyan', 'yellow', 'cyan', 'yellow'],
    ];
    for (const names of stacks) {
      const layers = [
        { filamentId: WHITE, thickness: 0.84 },
        ...names.map((n) => ({ filamentId: `bambu-${n}`, thickness: 0.08 })),
      ];
      const res = solveRecipe(opts(composite(layers, byId, SETTINGS)));
      expect(res.deltaE).toBeLessThan(0.35);
    }
  });

  it('reports the color and ΔE of exactly the stack it returns', () => {
    const o = opts(hexToRgb('#7b2cbf'));
    const res = solveRecipe(o);
    const lab = rgbToLab(composite(res.layers, byId, SETTINGS));
    expect(res.deltaE).toBeCloseTo(deltaE2000(lab, rgbToLab(o.target)), 9);
    expect(res.totalHeight).toBeCloseTo(res.layers.reduce((s, l) => s + l.thickness, 0), 9);
  });

  it('gives the same recipe every time and in any slot order', () => {
    const target = hexToRgb('#ff6b35');
    const a = solveRecipe(opts(target));
    expect(solveRecipe(opts(target))).toEqual(a);
    const reversed = spools('yellow', 'magenta', 'cyan', 'white');
    expect(solveRecipe(opts(target, { colors: reversed })).deltaE).toBeCloseTo(a.deltaE, 6);
  });

  it('more color layers never match worse', () => {
    const target = hexToRgb('#2f5d3a');
    const at = (colorLayers: number) => solveRecipe(opts(target, { settings: { ...SETTINGS, colorLayers } }));
    const runs = [3, 4, 5, 6, 7].map(at);
    runs.forEach((r, i) => expect(colorMm(r.layers)).toBeLessThanOrEqual((3 + i) * 0.08 + 1e-9));
    for (let i = 1; i < runs.length; i++) expect(runs[i].deltaE).toBeLessThan(runs[i - 1].deltaE + 0.4);
  });

  it('uses only loaded spools, the base as a color only when it is loaded', () => {
    const target = hexToRgb('#8fb7d9');
    const without = solveRecipe(opts(target, { colors: spools('cyan', 'magenta', 'black') }));
    const ids = without.layers.slice(1).map((l) => l.filamentId);
    expect(ids).not.toContain(WHITE);
    expect(ids.every((id) => ['bambu-cyan', 'bambu-magenta', 'bambu-black'].includes(id))).toBe(true);
  });

  it('face down, the top color sits on the plate at 0.2 mm', () => {
    const settings = { ...SETTINGS, printFlipped: true };
    const res = solveRecipe(opts(hexToRgb('#3b82f6'), { settings, baseThickness: 0.8 }));
    const top = res.layers[res.layers.length - 1];
    expect(res.layers.length).toBeGreaterThan(1);
    expect(top.thickness).toBeGreaterThanOrEqual(0.2);
    expect(((top.thickness - 0.2) / 0.08) % 1).toBeCloseTo(0, 6);
  });

  it('without a base the bottom color prints at 0.2 mm', () => {
    const res = solveRecipe(opts(hexToRgb('#22c55e'), { base: null, baseThickness: 0 }));
    expect(res.layers.length).toBeGreaterThan(0);
    expect(((res.layers[0].thickness - 0.2) / 0.08) % 1).toBeCloseTo(0, 6);
  });

  it('returns nothing for an empty AMS without a base', () => {
    const res = solveRecipe(opts({ r: 0.5, g: 0.5, b: 0.5 }, { colors: [], base: null, baseThickness: 0 }));
    expect(res.layers).toEqual([]);
    expect(res.totalHeight).toBe(0);
  });
});
