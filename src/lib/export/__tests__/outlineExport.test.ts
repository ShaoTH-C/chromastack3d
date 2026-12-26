import { describe, expect, it } from 'vitest';
import type { Filament, Layer } from '../../color/mixing';
import type { BatchBinRecipe, HeightMap } from '../../image/contract';
import { ringArea2, shapesOf, traceOutlines, type Shapes } from '../../image/outlines';
import { triangulate } from '../shapeMesh';
import { buildStl } from '../stlExport';
import { buildMultiRegion3Mf, type MultiExportOptions } from '../threeMfMulti';
import { makeHeightMap, openEdges, read3mf, readStl, signedVolume, stlVolume } from './meshProbe';

const W = 80;
const H = 60;
const CELL = 0.2;

const stack = (s: string): Layer[] =>
  s.split(' ').map((t) => ({ filamentId: t[0], thickness: Number(t.slice(1)) }));
const RECIPES = [stack('W.6 C.16 M.08'), stack('W.6 Y.32'), stack('W.6 M.24 C.4 Y.08'), stack('W.6')];
const heights = RECIPES.map((r) => r.reduce((s, l) => s + l.thickness, 0));

function picture(): HeightMap {
  const cells = new Uint16Array(W * H);
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const r = Math.hypot(x + 0.5 - 30, y + 0.5 - 32);
      cells[y * W + x] = r < 8 ? 3 : r < 20 ? 2 : y + 0.5 < 14 + 0.31 * (x + 0.5) ? 0 : 1;
      mask[y * W + x] = x + 0.5 - (y + 0.5) > 62 ? 0 : 1;
    }
  }
  const binRecipes = new Map<string, BatchBinRecipe>(
    RECIPES.map((layers, i) => [
      `bin_${i}`,
      { binId: `bin_${i}`, layers, predicted: { r: i / 4, g: 0.5, b: 0.5 }, deltaE: 1, totalHeight: heights[i] },
    ]),
  );
  return { width: W, height: H, physicalWidth: W * CELL, physicalHeight: H * CELL, pixelToBin: cells, binRecipes, alphaMask: mask };
}

const fil = (id: string): Filament => ({ id, name: id, brand: 'test', color: { r: 1, g: 1, b: 1 }, td: 1, hex: '#ffffff' });
const base: Omit<MultiExportOptions, 'heightMap'> = {
  filaments: new Map(['W', 'C', 'M', 'Y'].map((id) => [id, fil(id)])),
  amsSlots: ['W', 'C', 'M', 'Y'],
  baseFilamentId: 'W',
};

function binAreas(hm: HeightMap, flipRows = false): number[] {
  const labels = new Int32Array(W * H).fill(-1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (hm.alphaMask![y * W + x]) labels[(flipRows ? H - 1 - y : y) * W + x] = hm.pixelToBin[y * W + x];
    }
  }
  const o = traceOutlines(W, H, labels);
  return RECIPES.map((_, bin) => {
    const s = shapesOf(o, Uint8Array.from(RECIPES, (_r, i) => Number(i === bin)));
    let cells = 0;
    for (let r = 0; r + 1 < s.ringStart.length; r++) cells -= ringArea2(s, r) / 2;
    return cells * CELL * CELL;
  });
}

function stlOpenEdges(bytes: Uint8Array): number {
  const ids = new Map<string, number>();
  const tris: number[] = [];
  for (const t of readStl(bytes)) {
    for (const v of t.v) {
      const key = v.join(',');
      if (!ids.has(key)) ids.set(key, ids.size);
      tris.push(ids.get(key)!);
    }
  }
  return openEdges(tris);
}

describe('image export along the outlines', () => {
  const hm = picture();

  it.each([
    { printFlipped: false, addWhiteTop: false },
    { printFlipped: true, addWhiteTop: false },
    { printFlipped: true, addWhiteTop: true },
  ])('writes closed shells that hold each filament (flipped $printFlipped, cap $addWhiteTop)', (mode) => {
    const { parts } = read3mf(buildMultiRegion3Mf({ ...base, ...mode, heightMap: hm }));
    const areas = binAreas(hm);
    const total = areas.reduce((s, a) => s + a, 0);
    for (const p of parts) {
      expect(openEdges(p.triangles)).toBe(0);
      const want = p.label.includes('WhiteTop')
        ? 0.4 * total
        : RECIPES.reduce(
            (s, layers, bin) => s + areas[bin] * layers.reduce((t, l) => t + (l.filamentId === p.label ? l.thickness : 0), 0),
            0,
          );
      expect(signedVolume(p.vertices, p.triangles)).toBeCloseTo(want, 4);
    }
    expect(parts.map((p) => p.label).sort()).toEqual(
      mode.addWhiteTop ? ['C', 'M', 'W', 'W (WhiteTop)', 'Y'] : ['C', 'M', 'W', 'Y'],
    );
  });

  it.each([
    { printFlipped: false, shift: false },
    { printFlipped: false, shift: true },
    { printFlipped: true, shift: true },
  ])('keeps the preview outline (flipped $printFlipped, shifted $shift)', ({ printFlipped, shift }) => {
    const cells = ['0000', '0100', '0110', '0000'].flatMap((row) => [...row].map(Number));
    const heightMap = makeHeightMap(4, 4, cells, [stack('W.6'), stack('C.6')], CELL);
    if (shift) heightMap.edgeShift = new Int8Array(32).fill(20);
    const { parts } = read3mf(buildMultiRegion3Mf({ ...base, heightMap, printFlipped }));
    const { vertices } = parts.find((p) => p.label === 'C')!;
    const { points } = shapesOf(traceOutlines(4, 4, cells, null, heightMap.edgeShift), [0, 1]);
    const key = (x: number, y: number) => [x.toFixed(6), y.toFixed(6)].join();
    const expected = new Set<string>();
    const printed = new Set<string>();
    for (let i = 0; i < points.length; i += 2) {
      const y = points[i + 1];
      expected.add(key(points[i] * CELL, (printFlipped ? y : 4 - y) * CELL));
    }
    for (let i = 0; i < vertices.length; i += 3) printed.add(key(vertices[i], vertices[i + 1]));
    expect(printed).toEqual(expected);
  });

  it('uses far fewer triangles than a box per run of cells', () => {
    const { parts } = read3mf(buildMultiRegion3Mf({ ...base, heightMap: hm }));
    expect(parts.reduce((n, p) => n + p.triangles.length / 3, 0)).toBeLessThan(1500);
  });

  it('gives the same bytes for the same picture', () => {
    expect(buildMultiRegion3Mf({ ...base, heightMap: hm })).toEqual(buildMultiRegion3Mf({ ...base, heightMap: hm }));
  });

  it.each(['top', 'bottom'] as const)('STL is one closed surface around the columns (%s)', (viewFrom) => {
    const stl = buildStl(hm, { viewFrom });
    expect(stlOpenEdges(stl)).toBe(0);
    const areas = binAreas(hm, viewFrom === 'top');
    expect(stlVolume(readStl(stl))).toBeCloseTo(areas.reduce((s, a, bin) => s + a * heights[bin], 0), 3);
  });
});

describe('closed parts at any size', () => {
  function rings(w: number, seed: number): HeightMap {
    const cells = new Uint16Array(w * w);
    const mask = new Uint8Array(w * w);
    const coarse = (v: number) => (Math.floor(v * 0.6) + 0.5) / 0.6;
    for (let cy = 0; cy < w; cy++) {
      for (let cx = 0; cx < w; cx++) {
        const x = coarse(cx);
        const y = coarse(cy);
        const r = Math.hypot(x - w * 0.47 - seed, y - w * 0.52 + seed * 0.7);
        const wave = Math.sin(x * 0.045 + seed) * w * 0.08 + w * 0.75;
        cells[cy * w + cx] = r < w * 0.18 ? 3 : r < w * 0.41 ? 2 : y > wave ? 0 : 1;
        mask[cy * w + cx] = Math.hypot(x - w, y) < w * 0.2 ? 0 : 1;
      }
    }
    return { ...picture(), width: w, height: w, physicalWidth: w * CELL, physicalHeight: w * CELL, pixelToBin: cells, alphaMask: mask };
  }

  it('shares every edge between two triangles', () => {
    let parts = 0;
    for (const [w, seed] of [[130, 0.3], [240, 2.6]]) {
      for (const p of read3mf(buildMultiRegion3Mf({ ...base, heightMap: rings(w, seed) })).parts) {
        expect(openEdges(p.triangles)).toBe(0);
        parts++;
      }
    }
    expect(parts).toBe(8);
  });
});

describe('lines pulled off the cells', () => {
  const only = (bin: number) => RECIPES.map((_, i) => Number(i === bin));

  it.each([8, 11, 20])('draws none across another in a noisy picture (%i)', (seed) => {
    let state = seed * 7919;
    const random = () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const w = 32;
    const waves = Array.from({ length: 4 }, () => [random() * 0.4, random() * 0.4, random() * 6.3]);
    const cells = new Uint16Array(w * w);
    const shift = new Int8Array(w * w * 2);
    for (let i = 0; i < w * w; i++) {
      const v = waves.reduce((s, [a, b, c]) => s + Math.sin(a * (i % w) + b * Math.floor(i / w) + c), 0);
      cells[i] = ((Math.floor(v * 1.5) % 4) + 4) % 4;
      for (const k of [0, 1]) shift[i * 2 + k] = Math.round((random() - 0.5) * 200);
    }
    const o = traceOutlines(w, w, cells, null, shift);
    let area = 0;
    for (let bin = 0; bin < 4; bin++) {
      const s = shapesOf(o, only(bin));
      for (let k = 0; k + 1 < s.shapeStart.length; k++) expect(triangulate(s, k)).not.toBeNull();
      for (let r = 0; r + 1 < s.ringStart.length; r++) area -= ringArea2(s, r) / 2;
    }
    expect(area).toBe(w * w);
  });

  const corner = (): HeightMap => {
    const rows = ['00003333', '00003333', '11123333', '11123333', '11123333'];
    const edgeShift = new Int8Array(8 * 5 * 2);
    for (let y = 0; y < 5; y++) {
      if (y > 1) edgeShift[(y * 8 + 2) * 2] = 100;
      edgeShift[(y * 8 + 3) * 2] = -100;
    }
    return {
      ...picture(),
      width: 8, height: 5, physicalWidth: 8 * CELL, physicalHeight: 5 * CELL,
      pixelToBin: Uint16Array.from(rows.join(''), Number), alphaMask: undefined, edgeShift,
    };
  };

  it('keeps a corner where two nodes land on one spot', () => {
    const hm = corner();
    const s = shapesOf(traceOutlines(8, 5, hm.pixelToBin, null, hm.edgeShift), only(0));
    expect(-ringArea2(s, 0) / 2).toBe(3.5 * 2);
  });

  it.each(['top', 'bottom'] as const)('closes the walls there too (%s)', (viewFrom) => {
    expect(stlOpenEdges(buildStl(corner(), { viewFrom }))).toBe(0);
  });
});

describe('triangulate', () => {
  const shape = (points: number[]): Shapes => ({ points, ringStart: [0, points.length / 2], shapeStart: [0, 1] });

  it('fills the space between holes that line up', () => {
    const points = [0, 0, 0, 12, 14, 12, 14, 0, 2, 2, 5, 2, 5, 8, 2, 8, 8, 2, 12, 2, 10, 4];
    const tris = triangulate({ points, ringStart: [0, 4, 8, 11], shapeStart: [0, 3] }, 0)!;
    let area = 0;
    for (let t = 0; t < tris.length; t += 3) {
      const [ax, ay, bx, by, cx, cy] = [0, 1, 2].flatMap((k) => [points[tris[t + k] * 2], points[tris[t + k] * 2 + 1]]);
      area += ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
    }
    expect(Math.abs(area)).toBeCloseTo(14 * 12 - 3 * 6 - 4, 9);
  });

  it('covers an outline and winds like it', () => {
    const tris = triangulate(shape([0, 0, 0, 4, 3, 4, 3, 0]), 0)!;
    expect(tris).toHaveLength(6);
  });

  it('refuses an outline that crosses itself', () => {
    expect(triangulate(shape([0, 0, 0, 4, 6, 0, 6, 6]), 0)).toBeNull();
    expect(triangulate(shape([0, 0, 0, 6, 6, 0, 6, 4]), 0)).toBeNull();
  });

  it('closes a sliver with a flat triangle, so its walls have something to stand on', () => {
    expect(triangulate(shape([0, 0, 5, 0, 10, 0]), 0)).toHaveLength(3);
  });
});
