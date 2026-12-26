import { describe, expect, it } from 'vitest';
import { rgbToHex } from '../../../lib/color/conversion';
import { composite, type Filament, type Layer, type PrintSettings } from '../../../lib/color/mixing';
import { makeHeightMap } from '../../../lib/export/__tests__/meshProbe';
import { planPrint } from '../../../lib/export/printPlan';
import { DEFAULT_AMS_PRESET, DEFAULT_FILAMENTS } from '../../../lib/filaments/defaults';
import type { QuantizedImage } from '../../../lib/image/contract';
import { SURFACES } from '../../../store/defaults';
import { imagePlanInput, swatchPlanInput } from '../planView';
import { imageSheet, sheetBands, splitPages, swatchSheet, type SheetContext } from '../recipeSheet';

const filaments = new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const settings: PrintSettings = { base: { r: 1, g: 1, b: 1 }, layerStep: 0.08, model: 'kubelkaMunk' };
const baseFilamentId = 'bambu-white';
const layers: Layer[] = [
  { filamentId: 'bambu-white', thickness: 0.84 },
  { filamentId: 'bambu-cyan', thickness: 0.16 },
  { filamentId: 'bambu-yellow', thickness: 0.08 },
];

function context(over: Partial<PrintSettings> = {}): SheetContext {
  const s = { ...settings, ...over };
  const plan = planPrint(swatchPlanInput(layers, { amsSlots: DEFAULT_AMS_PRESET, baseFilamentId, filaments, settings: s }));
  return { plan, filaments, settings: s, baseFilamentId, t: (k) => k };
}

describe('sheetBands', () => {
  const spans = (c: SheetContext) => sheetBands(layers, c).map((b) => [b.name.split(' ').pop(), b.from, b.to]);

  it('numbers the printer layers from the plate up', () => {
    expect(spans(context())).toEqual([['White', 1, 9], ['Cyan', 10, 11], ['Yellow', 12, 12]]);
  });

  it('follows a face-down print and its white cap', () => {
    const flipped = context({ printFlipped: true, addWhiteTop: true, whiteTopThickness: 0.4 });
    const bands = spans(flipped);
    expect(bands.map((b) => b[0])).toEqual(['Yellow', 'Cyan', 'White', 'White']);
    expect(bands[0][1]).toBe(1);
  });
});

describe('sheets', () => {
  it('shows the swatch colour the result card shows', () => {
    const c = context();
    const sheet = swatchSheet(c, layers, '#3b4a2f', 40);
    expect(sheet.colors[0].predicted).toBe(rgbToHex(composite(layers, filaments, settings)));
    expect(sheet.facts[0]).toBe('⌀ 40 × 1.08 mm');
    expect(sheet.spools.map((s) => s.where)).toEqual(['AMS 1', 'AMS 2', 'AMS 4']);
  });

  it('gives no slot number to a spool that is not loaded', () => {
    const c = context();
    const amsSlots = ['bambu-white', 'bambu-cyan', null, null];
    const plan = planPrint(swatchPlanInput(layers, { amsSlots, baseFilamentId, filaments, settings }));
    const sheet = swatchSheet({ ...c, plan }, layers, '#3b4a2f', 40);
    expect(sheet.spools.map((s) => s.where)).toEqual(['AMS 1', 'AMS 2', 'export.notInAms']);
  });

  it('says what the prediction assumes', () => {
    const note = (over: Partial<PrintSettings>) => swatchSheet(context(over), layers, '#3b4a2f', 40).note;
    expect(note({})).toBe('sheet.note');
    expect(note({ base: SURFACES.dark })).toBe('sheet.note.dark');
    expect(note({ viewingMode: 'transmissive' })).toBe('sheet.note.backlit');
  });

  it('keeps names in any script', () => {
    const c = context();
    const renamed = new Map(filaments).set('bambu-cyan', { ...filaments.get('bambu-cyan')!, name: '拓竹 青色' });
    expect(swatchSheet({ ...c, filaments: renamed }, layers, '#3b4a2f', 40).colors[0].bands[1].name).toBe('拓竹 青色');
  });

  it('lists every colour of a picture with its stack', () => {
    const hm = makeHeightMap(2, 1, [0, 1], [layers, layers.slice(0, 2)], 10);
    const q: QuantizedImage = {
      width: 2,
      height: 1,
      pixelToBin: hm.pixelToBin,
      originalRgba: new Uint8ClampedArray(8),
      bins: ['#112233', '#445566'].map((hex, i) => ({ id: `bin_${i}`, hex, color: { r: 0, g: 0, b: 0 }, weight: 0.5, pixelCount: 1 })),
    };
    const plan = planPrint(imagePlanInput(hm, { amsSlots: DEFAULT_AMS_PRESET, baseFilamentId, filaments, settings }));
    const batch = { amsSlots: DEFAULT_AMS_PRESET, recipes: [...hm.binRecipes.values()], meanDeltaE: 2, maxDeltaE: 3, durationMs: 0 };
    const sheet = imageSheet({ ...context(), plan }, q, batch, hm);
    expect(sheet.colors.map((c) => [c.target, c.bands.length])).toEqual([['#112233', 3], ['#445566', 2]]);
    expect(sheet.picture?.colors).toHaveLength(2 * 4);
    expect([sheet.picture?.outlines.width, sheet.picture?.outlines.height]).toEqual([hm.width, hm.height]);
  });
});

describe('splitPages', () => {
  it('drops no colour and leaves no empty page', () => {
    for (const n of [1, 2, 31, 32, 33, 64, 200]) {
      const pages = splitPages(n, 330);
      expect(pages.reduce((a, b) => a + b, 0)).toBe(n);
      expect(Math.min(...pages)).toBeGreaterThan(0);
    }
    expect(splitPages(32, 330)).toHaveLength(1);
  });
});
