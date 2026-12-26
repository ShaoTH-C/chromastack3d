import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { hexToRgb } from '../../color/conversion';
import type { Filament } from '../../color/mixing';
import { isOnLayerGrid } from '../../export/printPlan';
import { firstLayer, layerSteps, NOZZLES } from '../../slicer';
import {
  STACK_LAYERS,
  buildCard3mf,
  cardBoxes,
  cardColors,
  cardMm,
  cardTrouble,
  layoutCard,
  makeCardSpec,
  markRects,
  stackReflectance,
} from '../card';

const lib = new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const W = 'bambu-white';
const { baseMm: BASE_MM, layerMm: LAYER_MM } = cardMm();
const loads: Record<string, (string | null)[]> = {
  four: [W, 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'],
  three: ['bambu-red', null, W, 'bambu-blue'],
  two: [null, W, 'bambu-black', null],
};
const top = BASE_MM + STACK_LAYERS * LAYER_MM;
const onGrid = (z: number) => {
  const k = (z - 0.2) / LAYER_MM;
  return z === 0 || Math.abs(k - Math.round(k)) < 1e-6;
};

describe('calibration card', () => {
  it('has the frozen layout for a full AMS', () => {
    const layout = layoutCard(makeCardSpec(loads.four, W, lib)!);
    expect([layout.cols, layout.rows, layout.width, layout.height]).toEqual([10, 5, 115, 60]);
    expect(layout.patches).toHaveLength(45);
    const code = (s: string[]) => s.map((id) => id[6]).join('');
    expect(code(layout.patches[0].stack)).toBe('wwwwc');
    expect(code(layout.patches[21].stack)).toBe('wwcmy');
    expect(code(layout.patches[44].stack)).toBe('wyymc');
    expect(code(layout.spec.mark)).toBe('wmccm');
    expect(layout.finders.map((f) => f.dot)).toEqual([false, true, true, true]);
  });

  it.each(Object.entries(loads))('%s spools: flat, on the layer grid, nothing overlapping', (_, slots) => {
    const spec = makeCardSpec(slots, W, lib)!;
    const layout = layoutCard(spec);
    const colors = cardColors(spec);
    expect(colors).toHaveLength(slots.filter(Boolean).length - 1);
    for (const p of layout.patches) {
      expect(p.stack).toHaveLength(STACK_LAYERS);
      expect(p.stack.every((id) => id === W || colors.includes(id))).toBe(true);
      expect(p.x1).toBeLessThanOrEqual(layout.width - 4);
      expect(p.y1).toBeLessThanOrEqual(layout.height - 4);
    }
    expect(new Set(layout.patches.map((p) => p.stack.join())).size).toBe(layout.patches.length);
    for (const id of colors) {
      expect(layout.patches.some((p) => p.stack.includes(id))).toBe(true);
    }

    const boxes = cardBoxes(layout);
    let volume = 0;
    const all = [...boxes.values()].flat();
    for (const b of all) {
      expect(onGrid(b.z0) && onGrid(b.z1)).toBe(true);
      expect(b.z1).toBeLessThanOrEqual(top + 1e-9);
      expect(b.x1 > b.x0 && b.y1 > b.y0 && b.z1 > b.z0).toBe(true);
      volume += (b.x1 - b.x0) * (b.y1 - b.y0) * (b.z1 - b.z0);
    }
    expect(volume).toBeCloseTo(layout.width * layout.height * top, 6);
    const above = all.filter((b) => b.z0 >= BASE_MM - 1e-9);
    for (let i = 0; i < above.length; i++) {
      for (let j = i + 1; j < above.length; j++) {
        const a = above[i];
        const b = above[j];
        const apart =
          a.x1 <= b.x0 + 1e-9 || b.x1 <= a.x0 + 1e-9 || a.y1 <= b.y0 + 1e-9 || b.y1 <= a.y0 + 1e-9 ||
          a.z1 <= b.z0 + 1e-9 || b.z1 <= a.z0 + 1e-9;
        if (!apart) throw new Error(`boxes ${i} and ${j} overlap`);
      }
    }
  });

  it('prints every patch where the layout says, bottom layer first', () => {
    const layout = layoutCard(makeCardSpec(loads.four, W, lib)!);
    const boxes = [...cardBoxes(layout)].flatMap(([id, list]) => list.map((b) => ({ id, ...b })));
    const at = (x: number, y: number, l: number) => {
      const z = BASE_MM + (l + 0.5) * LAYER_MM;
      const py = layout.height - y;
      return boxes.find((b) => x > b.x0 && x < b.x1 && py > b.y0 && py < b.y1 && z > b.z0 && z < b.z1)?.id;
    };
    const column = (x: number, y: number) => Array.from({ length: STACK_LAYERS }, (_, l) => at(x, y, l));
    for (const p of layout.patches) expect(column((p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2)).toEqual(p.stack);
    for (const f of layout.finders) {
      expect(column(f.x0 + 0.5, f.cy)).toEqual(layout.spec.mark);
      expect(column(f.cx, f.cy)).toEqual(f.dot ? layout.spec.mark : new Array(STACK_LAYERS).fill(W));
    }
  });

  it('marks are much darker than the white around them, without black', () => {
    const spec = makeCardSpec(loads.four, W, lib)!;
    const mark = stackReflectance(spec.mark, W, lib);
    const white = stackReflectance(new Array(STACK_LAYERS).fill(W), W, lib);
    expect(Math.max(...mark) / Math.min(...white)).toBeLessThan(0.45);
    expect(markRects(layoutCard(spec))).toHaveLength(4 * 4 + 3);
  });

  it('exports a 3MF with one part per spool on its AMS slot', () => {
    const layout = layoutCard(makeCardSpec(loads.three, W, lib)!);
    const { bytes, plan } = buildCard3mf(layout, lib);
    expect(plan.issues).toEqual([]);
    expect(plan.extruderOf).toMatchObject({ 'bambu-red': 1, [W]: 3, 'bambu-blue': 4 });
    expect(plan.layerHeight).toBe(LAYER_MM);
    const cfg = strFromU8(unzipSync(bytes)['Metadata/model_settings.config']);
    expect([...cfg.matchAll(/key="extruder" type="string" value="(\d)"/g)].map((m) => m[1])).toEqual(['1', '1', '3', '4']);
  });

  it('changes filament three times per colour layer and never in the base', () => {
    const layout = layoutCard(makeCardSpec(loads.four, W, lib)!);
    expect(buildCard3mf(layout, lib).plan.toolChanges).toBe(12);
  });

  it.each(NOZZLES)('prints as drawn with a %s mm nozzle', (n) => {
    const { baseMm, layerMm } = cardMm(n);
    expect(layerSteps(n)).toContain(layerMm);
    const layout = layoutCard(makeCardSpec(loads.four, W, lib, n)!);
    for (const b of [...cardBoxes(layout).values()].flat()) {
      expect(isOnLayerGrid(b.z0, layerMm, firstLayer(n)) && isOnLayerGrid(b.z1, layerMm, firstLayer(n))).toBe(true);
    }
    const { plan } = buildCard3mf(layout, lib);
    expect(plan).toMatchObject({ issues: [], nozzle: n, layerHeight: layerMm, firstLayerHeight: n / 2, toolChanges: 12 });
    expect(plan.maxHeight).toBeCloseTo(baseMm + STACK_LAYERS * layerMm, 6);
  });

  it('a 0.4 card is the same card as before there was a choice', () => {
    expect(makeCardSpec(loads.four, W, lib, 0.4)).toEqual(makeCardSpec(loads.four, W, lib));
    expect(makeCardSpec(loads.four, W, lib, 0.4)).not.toHaveProperty('nozzle');
    expect(cardMm()).toEqual({ baseMm: 0.84, layerMm: 0.08 });
  });

  it('needs the base spool in the AMS and at least one more', () => {
    expect(makeCardSpec(['bambu-cyan', null, null, null], W, lib)).toBeNull();
    expect(makeCardSpec([W, null, null, null], W, lib)).toBeNull();
    expect(makeCardSpec([W, 'gone', null, null], W, lib)).toBeNull();
  });

  it('says when a photo of the card could not be read', () => {
    const cream: Filament = { id: 'cream', name: 'Cream', brand: 'Other', color: hexToRgb('#f5ecd5'), td: 3, hex: '#f5ecd5' };
    const own = new Map(lib).set(cream.id, cream);
    const trouble = (slots: (string | null)[], base: string) => cardTrouble(makeCardSpec(slots, base, own)!, own);
    for (const slots of Object.values(loads)) expect(trouble(slots, W)).toBeNull();
    expect(trouble([W, 'bambu-yellow', null, null], W)).toBeNull();
    expect(trouble(['bambu-black', W, 'bambu-cyan', null], 'bambu-black')).toBe('darkBase');
    expect(trouble(['bambu-yellow', W, null, null], 'bambu-yellow')).toBe('darkBase');
    expect(trouble([W, 'cream', null, null], W)).toBe('paleMarks');
    expect(trouble([W, 'cream', 'bambu-red', null], W)).toBeNull();
  });
});
