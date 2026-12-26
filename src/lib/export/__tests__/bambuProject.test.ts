import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { hexToRgb } from '../../color/conversion';
import type { Filament, Layer } from '../../color/mixing';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { layerSteps, NOZZLES } from '../../slicer';
import {
  PRINTERS,
  findPrinter,
  fitsPlate,
  plateLayout,
  primeTower,
  projectConfig,
  purgeVolume,
  type Footprint,
} from '../bambuProject';
import { buildThreeMf } from '../threeMf';
import { buildMultiRegion3Mf } from '../threeMfMulti';
import { makeHeightMap, read3mf } from './meshProbe';

const P1S = findPrinter('P1S')!;
const byId = new Map(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const cmyw = ['bambu-white', 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'];
const spools = cmyw.map((id) => byId.get(id)!);
const box = (w: number, d: number): Footprint => ({ x0: 0, x1: w, y0: 0, y1: d });
const TOWER = { side: 46, gap: 8 };

describe('purgeVolume', () => {
  // "auto calculate" in Studio 02.06 with a P1S
  it.each([
    ['#ffffff', '#0086d6', 328],
    ['#0086d6', '#ffffff', 622],
    ['#ec008c', '#ffffff', 664],
    ['#f4ee2a', '#ffffff', 390],
    ['#ec008c', '#f4ee2a', 653],
    ['#000000', '#ffffff', 667],
    ['#c12e1f', '#ffffff', 612],
    ['#0a2989', '#ffffff', 666],
    ['#ffffff', '#000000', 187],
  ])('%s to %s is close to what Studio picks', (from, to, studio) => {
    const v = purgeVolume(hexToRgb(from), hexToRgb(to), 107);
    expect(v).toBeGreaterThan(studio * 0.85);
    expect(v).toBeLessThan(studio * 1.2);
  });
});

describe('plateLayout', () => {
  it('centres a small model with the tower on its left', () => {
    const { move, tower } = plateLayout(P1S, box(115, 60), TOWER);
    expect(move).toEqual([70.5, 98]);
    expect(tower).toEqual([16.5, 105]);
  });

  it('shifts a bigger one just enough for the tower', () => {
    const { move, tower } = plateLayout(P1S, box(190, 120), TOWER);
    expect(move).toEqual([59, 68]);
    expect(tower).toEqual([5, 105]);
  });

  it('puts the tower in front of a wide model', () => {
    const { move, tower } = plateLayout(P1S, box(240, 100), TOWER);
    expect(move).toEqual([8, 78]);
    expect(tower).toEqual([105, 24]);
  });

  it('drops the tower when nothing fits beside the model, and clears the corner', () => {
    const { move, tower } = plateLayout(P1S, box(230, 230), TOWER);
    expect(tower).toBeNull();
    expect(move).toEqual([21, 13]);
  });

  it('works from any origin', () => {
    const { move } = plateLayout(P1S, { x0: -20, x1: 20, y0: -20, y1: 20 }, null);
    expect(move).toEqual([128, 128]);
  });

  it('stays in the strip both nozzles reach', () => {
    const { move, tower } = plateLayout(findPrinter('H2D')!, box(230, 100), TOWER);
    expect(tower![0]).toBe(30);
    expect(move[0]).toBe(84);
    expect(fitsPlate(findPrinter('H2D')!, 300, 100)).toBe(false);
  });

  it.each(PRINTERS.map((p) => [p.id, p] as const))('keeps model, tower and corner apart on %s', (_, p) => {
    const [left, right] = p.shared ?? [0, p.bed[0]];
    for (const w of [20, 80, 120, 170, 195, 230, 246]) {
      for (const d of [20, 80, 170, 200, 246]) {
        if (!fitsPlate(p, w, d)) continue;
        for (const side of [0, 21, 46, 70]) {
          const { move: [x, y], tower } = plateLayout(p, box(w, d), side ? { side, gap: 6 } : null);
          expect(Math.min(x - left, y)).toBeGreaterThanOrEqual(5);
          expect(x + w).toBeLessThanOrEqual(right - 5);
          expect(y + d).toBeLessThanOrEqual(p.bed[1] - 5);
          if (p.corner) expect(x >= p.corner[0] || y >= p.corner[1]).toBe(true);
          if (!tower) continue;
          const [tx, ty] = tower;
          expect(tx + side + 6 <= x || ty + side + 6 <= y).toBe(true);
          expect(Math.min(tx - left, ty)).toBeGreaterThanOrEqual(5);
          if (p.corner) expect(tx >= p.corner[0] || ty >= p.corner[1]).toBe(true);
        }
      }
    }
  });
});

describe('primeTower', () => {
  const four = [0, 1, 2, 3].map(() => ({ brand: 'Bambu Lab' }));
  const flat = { filaments: 4, layerHeight: 0.08, height: 1.4 };

  it('is as big as the sliced one', () => {
    // measured in Studio 02.06: 46.1 mm at 0.08
    expect(primeTower(P1S, four, flat)!.side).toBeCloseTo(46.7, 1);
    expect(primeTower(P1S, four, { ...flat, filaments: 1 })).toBeNull();
  });

  it('grows with generic PLA, a second nozzle and the height', () => {
    const side = (...a: Parameters<typeof primeTower>) => primeTower(...a)!.side;
    expect(side(P1S, [four[0], null, four[1], four[2]], flat)).toBeCloseTo(56, 1);
    expect(side(findPrinter('H2D')!, four, flat)).toBeGreaterThan(50);
    const two = { filaments: 2, layerHeight: 0.2, height: 175 };
    expect(side(P1S, four, two)).toBeCloseTo(30 + 5.66, 1);
    expect(primeTower(P1S, four, two)!.gap).toBe(11);
  });
});

describe('projectConfig', () => {
  const setup = (id: string, filaments: (Filament | null)[] = spools) => ({
    printer: findPrinter(id)!,
    filaments,
    footprint: box(40, 40),
  });
  const read = (...a: Parameters<typeof projectConfig>) => JSON.parse(projectConfig(...a));

  it('names the presets a P1S uses', () => {
    const c = read(setup('P1S'), 0.08, [15, 105]);
    expect(c.printer_settings_id).toBe('Bambu Lab P1S 0.4 nozzle');
    expect(c.print_settings_id).toBe('0.08mm High Quality @BBL X1C');
    expect(c.filament_settings_id).toEqual(Array(4).fill('Bambu PLA Basic @BBL P1S 0.4 nozzle'));
    expect(c.filament_colour).toEqual(['#FFFFFF', '#0086D6', '#EC008C', '#F4EE2A']);
    expect([c.wipe_tower_x, c.wipe_tower_y]).toEqual([['15.0'], ['105.0']]);
    expect(c.different_settings_to_system).toEqual(['', '', '', '', '', '']);
  });

  it.each([
    ['P1S', 0.2, 0.08, '0.08mm High Quality @BBL X1C 0.2 nozzle', 'Bambu PLA Basic @BBL X1C 0.2 nozzle', ''],
    ['P1S', 0.6, 0.12, '0.18mm Standard @BBL X1C 0.6 nozzle', 'Bambu PLA Basic @BBL P1S 0.6 nozzle', 'layer_height'],
    ['A1', 0.6, 0.24, '0.24mm Optimal @BBL A1 0.6 nozzle', 'Bambu PLA Basic @BBL A1', ''],
    ['H2D', 0.8, 0.32, '0.32mm Balanced Strength @BBL H2D 0.8 nozzle', 'Bambu PLA Basic @BBL H2D 0.8 nozzle', ''],
  ])('%s with a %s mm nozzle at %s', (id, nozzle, step, process, pla, changed) => {
    const c = read(setup(id), step, [15, 105], nozzle);
    expect(c.printer_settings_id).toBe(`Bambu Lab ${id} ${nozzle} nozzle`);
    expect([c.print_settings_id, c.layer_height]).toEqual([process, String(step)]);
    expect(c.filament_settings_id).toEqual(Array(4).fill(pla));
    expect(new Set(c.nozzle_diameter)).toEqual(new Set([String(nozzle)]));
    expect(c.different_settings_to_system[0]).toBe(changed);
  });

  it.each([
    ['P1S', 0.4, 'Bambu PETG HF @BBL P1S 0.4 nozzle', 'Generic PETG'],
    ['P1S', 0.2, 'Bambu PETG HF @BBL X1C 0.2 nozzle', 'Generic PETG @0.2 nozzle'],
    ['P1S', 0.6, 'Bambu PETG HF @BBL X1C 0.8 nozzle', 'Generic PETG'],
    ['P2S', 0.8, 'Bambu PETG HF @BBL P2S 0.6 nozzle', 'Generic PETG @BBL P2S'],
    ['A1', 0.4, 'Bambu PETG HF @BBL A1', 'Generic PETG @BBL A1'],
    ['H2D', 0.4, 'Bambu PETG HF @BBL H2D 0.4 nozzle', 'Generic PETG @BBL H2D'],
  ])('PETG on a %s with a %s mm nozzle', (id, nozzle, bambu, generic) => {
    const filaments = [spools[0], { ...spools[1], brand: 'eSUN' }, null];
    const c = read({ ...setup(id, filaments), material: 'PETG' }, layerSteps(nozzle)[1], [15, 105], nozzle);
    expect(c.filament_settings_id).toEqual([bambu, generic, generic]);
    expect(c.filament_ids).toEqual(['GFG02', 'GFG99', 'GFG99']);
    expect(c.filament_type).toEqual(['PETG', 'PETG', 'PETG']);
  });

  it('fills an empty slot and uses generic PLA for other brands', () => {
    const c = read(setup('A1', [spools[0], null, { ...spools[1], brand: 'eSUN' }, spools[3]]), 0.12, null);
    expect(c.print_settings_id).toBe('0.12mm High Quality @BBL A1');
    expect(c.filament_settings_id).toEqual([
      'Bambu PLA Basic @BBL A1',
      'Generic PLA @BBL A1',
      'Generic PLA @BBL A1',
      'Bambu PLA Basic @BBL A1',
    ]);
    expect(c.filament_colour[1]).toBe('#FFFFFF');
    expect(c.different_settings_to_system[0]).toBe('enable_prime_tower');
    expect(c.enable_prime_tower).toBe('0');
  });

  it.each(PRINTERS.map((p) => p.id))('keeps every list the length Studio expects on %s', (id) => {
    const c = read(setup(id), 0.2, [15, 105]);
    const nozzles = c.nozzle_diameter.length;
    for (const key of Object.keys(c).filter((k) => /^filament_/.test(k))) expect(c[key]).toHaveLength(4);
    expect(c.flush_volumes_matrix).toHaveLength(16 * nozzles);
    expect(c.flush_volumes_vector).toHaveLength(8);
    expect(c.different_settings_to_system).toHaveLength(6);
    for (const n of NOZZLES) {
      for (const h of layerSteps(n)) {
        const p = read(setup(id), h, [15, 105], n);
        expect(p.print_settings_id).toMatch(n === 0.4 ? /^0\.\d\dmm [A-Z][\w ]+ @BBL \w+$/ : / nozzle$/);
        expect(p.print_settings_id.startsWith(`${h.toFixed(2)}mm`)).toBe(p.different_settings_to_system[0] === '');
        expect(p.layer_height).toBe(String(h));
        const studioHeight = ({ X2D: 261, H2D: 325, H2C: 325 } as Record<string, number>)[id];
        expect(p.printable_height).toBe(String(studioHeight ?? findPrinter(id)!.height));
      }
    }
  });
});

describe('3MF for a printer', () => {
  type Extras = Pick<Parameters<typeof buildThreeMf>[0], 'printer' | 'material'>;
  const layers: Layer[] = [
    { filamentId: 'bambu-white', thickness: 0.84 },
    { filamentId: 'bambu-cyan', thickness: 0.16 },
  ];
  const common = { filaments: byId, amsSlots: cmyw, baseFilamentId: 'bambu-white' };

  it('opens as a native project, model and tower placed', () => {
    const { entries, model } = read3mf(buildThreeMf({ ...common, layers, diameter: 40, printer: P1S }));
    expect(model).toContain('<metadata name="Application">BambuStudio-');
    expect(model).toContain('<item objectid="1" transform="1 0 0 0 1 0 0 0 1 128 128 0" printable="1" />');
    const c = JSON.parse(strFromU8(entries['Metadata/project_settings.config']));
    expect(c.filament_colour).toHaveLength(4);
    expect(c.layer_height).toBe('0.08');
    expect(c.printable_height).toBe('250');
    expect(c.filament_type).toEqual(Array(4).fill('PLA'));
  });

  it.each([
    ['a swatch', (o: Extras) => buildThreeMf({ ...common, ...o, layers })],
    ['an image', (o: Extras) => buildMultiRegion3Mf({ ...common, ...o, heightMap: makeHeightMap(2, 1, [0, 0], [layers]) })],
  ])('%s carries the material', (_, build) => {
    const { entries } = read3mf(build({ printer: P1S, material: 'PETG' }));
    const c = JSON.parse(strFromU8(entries['Metadata/project_settings.config']));
    expect(c.filament_type).toEqual(Array(4).fill('PETG'));
  });

  it('places an image by its printed size', () => {
    const heightMap = { ...makeHeightMap(2, 1, [0, 0], [layers]), physicalWidth: 80, physicalHeight: 40 };
    const { model } = read3mf(buildMultiRegion3Mf({ ...common, heightMap, printer: P1S }));
    expect(model).toContain('transform="1 0 0 0 1 0 0 0 1 88 108 0"');
  });

  it('stays plain geometry without one', () => {
    const bytes = buildThreeMf({ ...common, layers });
    expect(unzipSync(bytes)['Metadata/project_settings.config']).toBeUndefined();
    const { model } = read3mf(bytes);
    expect(model).toContain('<item objectid="1" printable="1" />');
    expect(model).not.toContain('BambuStudio');
  });
});
