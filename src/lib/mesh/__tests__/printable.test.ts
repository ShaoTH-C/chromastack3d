import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { findPrinter } from '../../export/bambuProject';
import { inMaterial } from '../../export/printPlan';
import { firstLayer, lineWidth, meshStep, NOZZLES } from '../../slicer';
import {
  buildMesh3mf,
  flatCos,
  gridOf,
  layerCount,
  layerMid,
  meshBoxes,
  meshPrintPlan,
  voxelize,
  type PrintableInput,
} from '../printable';
import { boxSoup, cylinderSoup, sphereSoup } from './solids';
import { countToolChanges } from '../wallMix';
import { weld } from '../weld';

function input(positions: Float32Array, size: [number, number, number], over: Partial<PrintableInput> = {}): PrintableInput {
  return {
    positions,
    size,
    uv: null,
    wrap: null,
    texWidth: 1,
    texHeight: 1,
    texelToBin: new Uint8Array(1),
    bins: [{ wall: [1], flat: [] }],
    base: 0,
    layerStep: 0.2,
    ...over,
  };
}

const FOUR: Partial<PrintableInput> = {
  wrap: 'cylindrical',
  texWidth: 8,
  texHeight: 1,
  // back 3, left 0, front 1, right 2
  texelToBin: new Uint8Array([3, 0, 0, 1, 1, 2, 2, 3]),
  bins: [
    { wall: [1, 3], flat: [1, 0] },
    { wall: [2, 3], flat: [2, 0] },
    { wall: [2, 1], flat: [3, 0] },
    { wall: [3], flat: [3, 0] },
  ],
};

describe('layers', () => {
  it('counts the layers the slicer prints', () => {
    expect(layerCount(20, 0.12)).toBe(166);
    expect(layerCount(0.2, 0.08)).toBe(1);
    expect(layerMid(0, 0.12)).toBeCloseTo(0.1);
    expect(layerMid(2, 0.12)).toBeCloseTo(0.38);
  });

  it('slices a cube, a cylinder and a sphere to the right area', () => {
    const area = (stats: { layerCells: Uint32Array; cellMm: number }, k: number) => stats.layerCells[k] * stats.cellMm ** 2;
    const cube = voxelize(input(boxSoup(20, 16, 10), [20, 16, 10]));
    expect(cube.openRows).toBe(0);
    for (const k of [0, 10, cube.layers - 1]) expect(area(cube, k) / 320).toBeGreaterThan(0.98);
    for (const k of [0, 10, cube.layers - 1]) expect(area(cube, k) / 320).toBeLessThan(1.02);

    const cyl = voxelize(input(cylinderSoup(12.5, 10).positions, [25, 25, 10]));
    expect(Math.abs(area(cyl, 20) / (Math.PI * 12.5 ** 2) - 1)).toBeLessThan(0.02);

    const ball = voxelize(input(sphereSoup(12).positions, [24, 24, 24]));
    const k = 30;
    const r2 = 144 - (layerMid(k, 0.2) - 12) ** 2;
    expect(Math.abs(area(ball, k) / (Math.PI * r2) - 1)).toBeLessThan(0.02);
    expect(ball.openRows).toBe(0);
  });
});

describe('nozzles', () => {
  it.each(NOZZLES)('a cube comes out whole with a %s mm nozzle', (nozzle) => {
    const layerStep = meshStep(nozzle);
    const cube = input(boxSoup(20, 16, 10), [20, 16, 10], { nozzle, layerStep, bins: [{ wall: [1, 2], flat: [1, 0] }] });
    const stats = voxelize(cube);
    expect(stats.cellMm).toBe(nozzle);
    expect(stats.layers).toBe(layerCount(10, layerStep, firstLayer(nozzle)));
    expect((stats.layerCells[3] * nozzle ** 2) / 320).toBeCloseTo(1, 1);
    const { boxes } = meshBoxes(cube);
    const z = boxes.bySlot.flatMap((list) => Array.from(list).filter((_, i) => i % 6 > 3));
    for (const v of z) {
      const k = (v - firstLayer(nozzle)) / layerStep;
      expect(v === 0 || Math.abs(k - Math.round(k)) < 1e-4 || Math.abs(v - 10) < 1e-4).toBe(true);
    }
    const { bytes } = buildMesh3mf(cube, { title: 'x', slots: ['a', 'b', 'c', null], filaments: [] });
    const wall = /key="wall_loops" type="string" value="(\d+)"/.exec(strFromU8(unzipSync(bytes)['Metadata/model_settings.config']))!;
    expect(Number(wall[1]) * lineWidth(nozzle)).toBeGreaterThanOrEqual(1.6);
  });

  it('a wider line needs a flatter slope', () => {
    expect(flatCos(0.12, 0.8)).toBeGreaterThan(flatCos(0.12, 0.2));
    expect(flatCos(0.12, 0.4)).toBe(flatCos(0.12));
  });
});

describe('voxelize', () => {
  it('puts each colour on its side of the model and alternates the cycle', () => {
    const size: [number, number, number] = [20, 20, 20];
    const { w, h } = gridOf(size);
    const seen: Record<number, { front: number; back: number; left: number; right: number }> = {};
    voxelize(input(boxSoup(20, 20, 20), size, FOUR), (k, grid) => {
      if (k !== 40 && k !== 41) return;
      const mid = Math.floor(w / 2);
      seen[k] = {
        front: grid[1 * w + mid],
        back: grid[(h - 2) * w + mid],
        left: grid[Math.floor(h / 2) * w + 1],
        right: grid[Math.floor(h / 2) * w + w - 2],
      };
    });
    expect(seen[40]).toEqual({ front: 2, back: 3, left: 1, right: 2 });
    expect(seen[41]).toEqual({ front: 3, back: 3, left: 3, right: 1 });
  });

  // the 30 mm sample vase in Studio 02.06
  it.each([
    [0.2, 234, 300, 29424, 1533],
    [0.6, 127, 167, 16477, 286.7],
    [0.8, 95, 125, 12462, 212.8],
  ])('%f mm nozzle, %i swaps', (nozzle, toolChanges, layers, solidCells, minutes) => {
    const stats = { layerMasks: new Uint8Array(1), toolChanges, layers, solidCells, cellMm: 1 };
    expect(Math.abs(meshPrintPlan(stats, ['w', 'c', 'm', 'y'], 0.1, 30, nozzle).minutes! / minutes - 1)).toBeLessThan(0.05);
  });

  it('PETG through 0.2 mm takes longer', () => {
    const stats = { layerMasks: new Uint8Array(1), toolChanges: 234, layers: 300, solidCells: 29424, cellMm: 1 };
    const plan = meshPrintPlan(stats, ['w', 'c', 'm', 'y'], 0.1, 30, 0.2);
    // the same vase in PETG HF
    expect(Math.abs(inMaterial(plan, 'PETG').minutes! / 2612 - 1)).toBeLessThan(0.05);
    expect(inMaterial(plan, 'PETG').purgeMinutes).toBeGreaterThan(plan.purgeMinutes);
    expect(inMaterial(plan, 'PLA')).toBe(plan);
  });

  it('predicts the swaps from the filaments of each layer', () => {
    const stats = voxelize(input(boxSoup(10, 10, 10), [10, 10, 10], { bins: [{ wall: [1, 2], flat: [] }] }));
    expect(Array.from(stats.layerMasks.slice(0, 4))).toEqual([2, 4, 2, 4]);
    expect(stats.toolChanges).toBe(stats.layers - 1);
    expect(stats.toolChanges).toBe(countToolChanges(stats.layerMasks));
    const plan = meshPrintPlan(stats, ['w', 'c', null, 'y'], 0.2, 10);
    expect(plan.minutes).toBe(Math.round(2.12 * stats.toolChanges + 0.155 * stats.layers + 0.00066 * stats.solidCells * stats.cellMm ** 2));
    expect(stats.solidCells).toBeGreaterThan(0);
    expect(stats.solidCells).toBeLessThanOrEqual(stats.layerCells.reduce((a, b) => a + b, 0));
    expect(plan.extruders.map((x) => [x.extruder, x.filamentId])).toEqual([[2, 'c']]);
    expect(plan.extruderOf).toEqual({ w: 1, c: 2, y: 4 });
    expect(plan.purgeGrams).toBeCloseTo(stats.toolChanges * 0.55);
    expect(plan.purgeMinutes).toBeCloseTo(stats.toolChanges * 1.5);
  });

  it('flat faces take the recipe counted in from the surface', () => {
    const size: [number, number, number] = [10, 10, 10];
    const { w, h } = gridOf(size);
    const centre = Math.floor(h / 2) * w + Math.floor(w / 2);
    const at: number[] = [];
    const stats = voxelize(input(boxSoup(10, 10, 10), size, { bins: [{ wall: [0], flat: [3, 2, 1] }] }), (k, grid) => {
      at[k] = grid[centre];
    });
    const n = stats.layers;
    expect(at.slice(0, 4)).toEqual([3, 2, 1, 255]);
    expect(at.slice(n - 4)).toEqual([255, 1, 2, 3]);
  });

  it('keeps the wall mix in front of a face recipe, except in the face layer itself', () => {
    const size: [number, number, number] = [10, 10, 10];
    const { w, h, cell } = gridOf(size);
    const row = Math.floor(h / 2) * w;
    const rim = row + 1;
    const inner = row + 1 + Math.round(2 / cell);
    const seen: number[][] = [];
    const stats = voxelize(input(boxSoup(10, 10, 10), size, { bins: [{ wall: [1], flat: [3, 2, 0, 0] }] }), (k, grid) => {
      seen[k] = [grid[rim], grid[inner], grid[row]];
    });
    const n = stats.layers;
    expect(seen[n - 1]).toEqual([3, 3, 3]);
    expect(seen[n - 2]).toEqual([1, 2, 1]);
    expect(seen[n - 3]).toEqual([1, 0, 1]);
    expect(seen[0]).toEqual([3, 3, 3]);
    expect(seen[1]).toEqual([1, 2, 1]);
    expect(seen[n >> 1]).toEqual([1, 1, 1]);
  });

  it('colours a slope as deep downwards as a wall is thick', () => {
    const { w, h, cell } = gridOf([24, 24, 24]);
    const near = Math.floor(h / 2) * w + Math.floor(w / 2) - Math.round(2 / cell);
    const at: number[] = [];
    const halves = { wrap: 'topDown' as const, texWidth: 2, texHeight: 1, texelToBin: new Uint8Array([0, 1]) };
    const bins = [{ wall: [1, 2], flat: [3, 3, 3] }, { wall: [0], flat: [3, 3, 3] }];
    const stats = voxelize(input(sphereSoup(12).positions, [24, 24, 24], { ...halves, bins }), (k, grid) => {
      at[k] = grid[near];
    });
    const n = stats.layers;
    const coloured = at.flatMap((v, k) => (v === 255 ? [] : [k]));
    const upper = coloured.filter((k) => k > n / 2);
    const lower = coloured.filter((k) => k < n / 2);
    expect(upper.length === 8 || upper.length === 9).toBe(true);
    expect(lower.length === 8 || lower.length === 9).toBe(true);
    expect(upper[upper.length - 1]).toBeGreaterThan(n - 3);
    for (const k of coloured) expect(at[k]).toBe([1, 2][k % 2]);
    expect(stats.flatZ).toEqual([]);
  });

  it('gives a recipe to real faces only, not to gentle slopes', () => {
    const bins = [{ wall: [0], flat: [3, 2, 1] }];
    const cube = voxelize(input(boxSoup(10, 10, 10), [10, 10, 10], { bins }));
    expect(cube.flatZ).toEqual([0, 10]);
    const ball = voxelize(input(sphereSoup(12).positions, [24, 24, 24], { bins }));
    expect(ball.flatZ).toEqual([]);
    expect(flatCos(0.08)).toBeGreaterThan(flatCos(0.2));
    expect(flatCos(0.2)).toBeGreaterThan(Math.SQRT1_2);
  });

  it('gives a speck the filament next to it, not the most used one', () => {
    const texelToBin = new Uint8Array(128).fill(0);
    for (let i = 32; i < 64; i++) texelToBin[i] = 1;
    texelToBin[48] = 2;
    const bins = [{ wall: [1], flat: [] }, { wall: [2], flat: [] }, { wall: [3], flat: [] }];
    const size: [number, number, number] = [20, 20, 6];
    const seen = new Set<number>();
    let near = 0;
    const { w, h } = gridOf(size);
    const stats = voxelize(input(cylinderSoup(10, 6, 128).positions, size, { wrap: 'cylindrical', texWidth: 128, texHeight: 1, texelToBin, bins }), (k, grid) => {
      if (k !== 10) return;
      const a = (48.5 / 128 - 0.5) * 2 * Math.PI - Math.PI / 2;
      const i = Math.floor(w / 2 + (9.6 * Math.cos(a)) / 0.4);
      const j = Math.floor(h / 2 + (9.6 * Math.sin(a)) / 0.4);
      near = grid[j * w + i];
      for (const v of grid) seen.add(v);
    });
    expect(near).toBe(2);
    expect(seen.has(3)).toBe(false);
    for (const m of stats.layerMasks) expect(m & 8).toBe(0);
  });

  it('ignores a surface buried inside another shell', () => {
    const outer = boxSoup(20, 20, 20);
    const body = boxSoup(19.2, 19.2, 19.2).map((v, i) => (i % 3 === 2 ? v + 0.4 : v));
    const positions = new Float32Array([...outer, ...body]);
    const uv = new Float32Array(24 * 6);
    for (let t = 0; t < 24; t++) for (let c = 0; c < 3; c++) uv.set([t < 12 ? 0.25 : 0.75, 0.5], t * 6 + c * 2);
    const two = { uv, texWidth: 2, texHeight: 1, texelToBin: new Uint8Array([0, 1]), bins: [{ wall: [1], flat: [1, 1] }, { wall: [2], flat: [2, 2] }] };
    const seen = new Set<number>();
    const stats = voxelize(input(positions, [20, 20, 20], two), (_k, grid) => {
      for (const v of grid) seen.add(v);
    });
    expect(seen.has(2)).toBe(false);
    expect(seen.has(1)).toBe(true);
    for (const m of stats.layerMasks) expect(m & 4).toBe(0);
    expect(stats.flatZ).toEqual([0, 20]);
    const horn = boxSoup(4, 4, 30);
    const out = voxelize(input(new Float32Array([...boxSoup(20, 20, 20), ...horn]), [20, 20, 30], two));
    expect(out.layerMasks[out.layers - 5] & 4).toBe(4);
    expect(out.layerMasks[10] & 4).toBe(0);
  });

  it('keeps the interior on a filament the layer already uses', () => {
    const stats = voxelize(input(boxSoup(20, 20, 6), [20, 20, 6], { bins: [{ wall: [1, 0], flat: [] }] }));
    for (const m of stats.layerMasks) expect(m === 1 || m === 2).toBe(true);
  });

  it('gets through an open mesh', () => {
    const open = boxSoup(10, 10, 10).slice(0, 10 * 9);
    expect(weld(open).openEdges).toBeGreaterThan(0);
    const stats = voxelize(input(open, [10, 10, 10]));
    expect(stats.layers).toBe(layerCount(10, 0.2));
  });
});

const AMS = {
  slots: ['bambu-white', 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'],
  filaments: DEFAULT_FILAMENTS,
};

describe('boxes', () => {
  const size: [number, number, number] = [20, 20, 8];
  const { boxes, stats } = meshBoxes(input(boxSoup(20, 20, 8), size, FOUR));
  const { w, h, cell, ox } = gridOf(size);

  function cover(k: number): Int8Array {
    const z = layerMid(k, 0.2);
    const owner = new Int8Array(w * h).fill(-1);
    boxes.bySlot.forEach((list, slot) => {
      for (let b = 0; b < list.length; b += 6) {
        if (z < list[b + 4] || z > list[b + 5]) continue;
        for (let j = list[b + 2]; j < list[b + 3]; j++) {
          for (let i = list[b]; i < list[b + 1]; i++) {
            expect(owner[j * w + i]).toBe(-1);
            owner[j * w + i] = slot;
          }
        }
      }
    });
    return owner;
  }

  it('never overlap within a layer', () => {
    for (const k of [0, 1, 12, 13, stats.layers - 1]) cover(k);
  });

  it('cover the wall and one cell past it', () => {
    const owner = cover(12);
    const j = Math.floor(h / 2);
    for (let i = 0; i < w; i++) {
      const x = ox + (i + 0.5) * cell;
      const depth = 10 - Math.abs(x);
      if (depth > -cell && depth < 1.2) expect(owner[j * w + i]).toBeGreaterThan(0);
    }
  });

  it('write a 3MF with the model and one modifier per filament', () => {
    const { bytes } = buildMesh3mf(input(boxSoup(20, 20, 8), size, FOUR), { title: 'cube', ...AMS });
    const files = unzipSync(bytes);
    const config = strFromU8(files['Metadata/model_settings.config']);
    expect(config.match(/subtype="normal_part"/g)).toHaveLength(1);
    expect(config.match(/subtype="modifier_part"/g)!.length).toBeGreaterThanOrEqual(3);
    expect(config).toContain('key="layer_height" type="string" value="0.2"');
    expect(config).toContain('key="wall_loops" type="string" value="4"');
    expect(config).toContain('key="top_shell_layers" type="string" value="8"');
    expect(config).toContain('key="bottom_shell_layers" type="string" value="8"');
    expect(config).toContain('key="top_shell_thickness" type="string" value="0"');
    expect(files['Metadata/project_settings.config']).toBeUndefined();
    const model = strFromU8(files['3D/3dmodel.model']);
    expect(model.split('</object>')[0].match(/<vertex /g)).toHaveLength(8);
  });

  it('puts each colour box on its spool and on its side of the model', () => {
    const { bytes } = buildMesh3mf(input(boxSoup(20, 20, 8), size, FOUR), { title: 'cube', ...AMS });
    const files = unzipSync(bytes);
    const config = strFromU8(files['Metadata/model_settings.config']);
    const extruder = new Map(
      [...config.matchAll(/<part id="(\d+)".*?key="name" type="string" value="([^"]+)".*?key="extruder" type="string" value="(\d)"/gs)].map(
        ([, id, name, n]) => [name, { id, n: Number(n) }],
      ),
    );
    expect(extruder.get('Model')?.n).toBe(1);
    const model = strFromU8(files['3D/3dmodel.model']);
    const boxesOf = (id: string) => {
      const xml = model.split(`<object id="${id}"`)[1].split('</object>')[0];
      const v = [...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((m) => m.slice(1).map(Number));
      return Array.from({ length: v.length / 8 }, (_, i) => [...v[i * 8], ...v[i * 8 + 6]]);
    };
    const colorsAt = (x: number, y: number) =>
      ['Color 2', 'Color 3', 'Color 4'].filter((name) =>
        boxesOf(extruder.get(name)!.id).some(
          ([x0, y0, z0, x1, y1, z1]) => x > x0 && x < x1 && y > y0 && y < y1 && z1 > 3.5 && z0 < 4.5,
        ),
      );
    for (const n of [2, 3, 4]) expect(extruder.get(`Color ${n}`)?.n).toBe(n);
    expect(colorsAt(0.05, -9.7)).toEqual(['Color 3', 'Color 4']);
    expect(colorsAt(-9.7, 0.05)).toEqual(['Color 2', 'Color 4']);
    expect(colorsAt(9.7, 0.05)).toEqual(['Color 2', 'Color 3']);
  });

  it('brings the printer and the spools along when one is picked', () => {
    const { bytes } = buildMesh3mf(input(boxSoup(20, 20, 8), size, FOUR), { title: 'cube', ...AMS, printer: findPrinter('P1S') });
    const files = unzipSync(bytes);
    const project = JSON.parse(strFromU8(files['Metadata/project_settings.config']));
    expect(project.printer_settings_id).toBe('Bambu Lab P1S 0.4 nozzle');
    expect(project.layer_height).toBe('0.2');
    expect(project.filament_colour).toHaveLength(4);
    expect(strFromU8(files['3D/3dmodel.model'])).toMatch(/transform="1 0 0 0 1 0 0 0 1 128 128 0"/);
  });
});
