import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { rgbToLinear } from '../../../lib/color/conversion';
import type { Filament, Layer } from '../../../lib/color/mixing';
import { cellBoxes, makeHeightMap, read3mf } from '../../../lib/export/__tests__/meshProbe';
import { buildMultiRegion3Mf } from '../../../lib/export/threeMfMulti';
import type { HeightMap, QuantizedImage } from '../../../lib/image/contract';
import { fitDistance, FOV } from '../../ui/FittedControls';
import { buildReliefMesh, type ReliefMesh, type ReliefOptions } from '../HeightMapPreview3D';
import { comparisonPixels } from '../PredictedPreview';

vi.mock('@react-three/fiber', () => ({}));
vi.mock('@react-three/drei', () => ({}));

const band = (filamentId: string, thickness: number): Layer => ({ filamentId, thickness });

function toImage(hm: HeightMap): QuantizedImage {
  const cells = hm.width * hm.height;
  return {
    width: hm.width,
    height: hm.height,
    pixelToBin: hm.pixelToBin,
    alphaMask: hm.alphaMask,
    originalRgba: new Uint8ClampedArray(cells * 4).fill(255),
    bins: [...hm.binRecipes.values()].map((r) => ({
      id: r.binId,
      color: r.predicted,
      hex: '#000000',
      weight: 1 / hm.binRecipes.size,
      pixelCount: 1,
    })),
  };
}

function relief(hm: HeightMap, solved = true, opts: Partial<ReliefOptions> = {}): ReliefMesh {
  return buildReliefMesh(toImage(hm), solved ? [...hm.binRecipes.values()] : null, {
    physicalWidth: hm.physicalWidth,
    physicalHeight: hm.physicalHeight,
    baseThickness: 0,
    baseColor: { r: 1, g: 1, b: 1 },
    ...opts,
  });
}

function pixels(hm: HeightMap, solved = true) {
  return comparisonPixels(toImage(hm), solved ? [...hm.binRecipes.values()] : null);
}

function topAt(m: ReliefMesh, x: number, z: number): { y: number; red: number } | undefined {
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => m.indices[t + k] * 3);
    const p = m.positions;
    if (p[a + 1] !== p[b + 1] || p[a + 1] !== p[c + 1]) continue;
    const side = (i: number, j: number) => (p[j] - p[i]) * (z - p[i + 2]) - (p[j + 2] - p[i + 2]) * (x - p[i]);
    const d = [side(a, b), side(b, c), side(c, a)];
    if (d.every((v) => v > 0) || d.every((v) => v < 0)) return { y: p[a + 1], red: m.colors[a] };
  }
  return undefined;
}

function topOfCell(m: ReliefMesh, cols: number, rows: number, col: number, row: number) {
  return topAt(m, ((col + 0.37) / cols - 0.5) * m.size[0], ((row + 0.61) / rows - 0.5) * m.size[1]);
}

function wallHeights(m: ReliefMesh): number[] {
  const flat = new Set<number>();
  for (let t = 0; t < m.indices.length; t += 3) {
    const v = [0, 1, 2].map((k) => m.indices[t + k]);
    if (v.every((i) => m.positions[i * 3 + 1] === m.positions[v[0] * 3 + 1])) v.forEach((i) => flat.add(i));
  }
  const out: number[] = [];
  for (let i = 0; i < m.positions.length / 3; i++) if (!flat.has(i)) out.push(m.positions[i * 3 + 1]);
  return out;
}

const lit = (v: number) => Math.fround(rgbToLinear({ r: v, g: v, b: v }).r);

const alphas = (rgba: Uint8ClampedArray) => Array.from(rgba).filter((_, i) => i % 4 === 3);

describe('orientation', () => {
  const W = 2;
  const H = 3;
  const CELL = 10;
  const FINE = 3;
  const hm = makeHeightMap(W, H, [0, 1, 1, 1, 2, 0], [
    [band('white', 0.6), band('cyan', 0.08)],
    [band('white', 0.6), band('magenta', 0.16)],
    [band('white', 0.6)],
  ], CELL, undefined, FINE);
  const filaments = new Map<string, Filament>(
    ([['white', 1, 1, 1], ['cyan', 0, 0.53, 0.84], ['magenta', 0.9, 0, 0.5]] as const).map(
      ([id, r, g, b]) => [id, { id, name: id, brand: 'test', color: { r, g, b }, td: 1, hex: '#000000' }],
    ),
  );

  function exportFace(printFlipped: boolean): string[] {
    const { parts } = read3mf(buildMultiRegion3Mf({
      heightMap: hm,
      filaments,
      amsSlots: ['white', 'cyan', 'magenta', null],
      baseFilamentId: 'white',
      printFlipped,
    }));
    const all = parts.flatMap((p) => cellBoxes(p, CELL).map((b) => ({ ...b, filament: p.label })));
    const face: string[] = [];
    for (let row = 0; row < H; row++) {
      for (let col = 0; col < W; col++) {
        const x = (col + 0.5) * CELL;
        // turned over, the front edge is up
        const y = ((printFlipped ? row : H - 1 - row) + 0.5) * CELL;
        const column = all
          .filter((b) => b.x0 < x && x < b.x1 && b.y0 < y && y < b.y1)
          .sort((a, b) => a.z0 - b.z0);
        face.push(column[printFlipped ? 0 : column.length - 1].filament);
      }
    }
    return face;
  }

  const image = toImage(hm);
  const topFilament = (isBin: (red: number) => boolean) => {
    const bin = image.bins.find((b) => isBin(b.color.r))!;
    return hm.binRecipes.get(bin.id)!.layers.at(-1)!.filamentId;
  };
  const cells = Array.from({ length: W * H }, (_, i) => [i % W, Math.floor(i / W)]);

  it.each([false, true])('both previews show the visible face of the export (flipped: %s)', (flipped) => {
    const face = exportFace(flipped);
    const m = relief(hm);
    expect(cells.map(([col, row]) => topFilament((r) => lit(r) === topOfCell(m, W, H, col, row)!.red))).toEqual(face);
    const { predicted } = pixels(hm);
    const reds = cells.map(([col, row]) => predicted[((row * FINE + 1) * W * FINE + col * FINE + 1) * 4]);
    expect(reds.map((red) => topFilament((r) => Math.round(r * 255) === red))).toEqual(face);
  });
});

describe('cells that print nothing', () => {
  const solid = [band('cyan', 0.4)];

  it.each([
    ['no layers', []],
    ['only empty layers', [band('cyan', 0)]],
  ] as [string, Layer[]][])('are holes when the recipe has %s', (_, empty) => {
    const hm = makeHeightMap(3, 1, [0, 1, 0], [solid, empty]);
    const m = relief(hm);
    const [left, middle, right] = [0, 1, 2].map((col) => topOfCell(m, 3, 1, col, 0));
    expect(middle).toBeUndefined();
    expect(left!.y).toBeGreaterThan(0);
    expect(right!.y).toBe(left!.y);
    const walls = wallHeights(m);
    expect(walls).toHaveLength(2 * 4 * 4);
    expect([...new Set(walls)].sort()).toEqual([0, left!.y]);
    const { original, predicted } = pixels(hm);
    expect(alphas(predicted)).toEqual([255, 0, 255]);
    expect(alphas(original)).toEqual([255, 255, 255]);
  });

  it('are still drawn while the bin waits for its recipe', () => {
    const hm = makeHeightMap(3, 1, [0, 1, 0], [solid, []]);
    const m = relief(hm, false);
    for (const col of [0, 1, 2]) expect(topOfCell(m, 3, 1, col, 0)!.y).toBeGreaterThan(0);
    expect(alphas(pixels(hm, false).predicted)).toEqual([255, 255, 255]);
  });

  it('are holes on both sides when masked', () => {
    const hm = makeHeightMap(3, 1, [0, 0, 0], [solid], 10, [1, 0, 1]);
    const m = relief(hm);
    expect(topOfCell(m, 3, 1, 1, 0)).toBeUndefined();
    expect(wallHeights(m)).toHaveLength(2 * 4 * 4);
    const { original, predicted } = pixels(hm);
    expect(alphas(predicted)).toEqual([255, 0, 255]);
    expect(alphas(original)).toEqual([255, 0, 255]);
  });
});

describe('buildReliefMesh', () => {
  it('counts every band of a filament that comes back higher up', () => {
    const hm = makeHeightMap(2, 1, [0, 1], [
      [band('white', 0.08), band('magenta', 0.08), band('white', 0.16)],
      [band('white', 0.32)],
    ]);
    const m = relief(hm);
    const [a, b] = [0, 1].map((col) => topOfCell(m, 2, 1, col, 0)!);
    expect(a.y).toBeGreaterThan(0);
    expect(a.y).toBeCloseTo(b.y, 5);
  });

  it('paints the base plate in its own color', () => {
    const hm = makeHeightMap(1, 1, [0], [[band('white', 0.6), band('cyan', 0.4)]]);
    const m = relief(hm, true, { baseThickness: 0.6, baseColor: { r: 0.5, g: 0.5, b: 0.5 } });
    expect(wallHeights(m)).toHaveLength(8 * 4);
    expect(Array.from(m.colors).filter((v, i) => i % 3 === 0 && v === lit(0.5))).toHaveLength(4 * 4);
  });

  it('stands every wall on the outline of a top', () => {
    const hm = makeHeightMap(5, 5, Array.from({ length: 25 }, (_, i) => Number(Math.hypot((i % 5) - 2, Math.floor(i / 5) - 2) < 1.5)), [
      [band('cyan', 0.4)],
      [band('cyan', 1)],
    ], 10, undefined, 4);
    const m = relief(hm);
    const key = (i: number) => Array.from(m.positions.subarray(i * 3, i * 3 + 3), (v) => v.toFixed(4)).join();
    const flat = new Set<string>();
    for (let t = 0; t < m.indices.length; t += 3) {
      const v = [0, 1, 2].map((k) => m.indices[t + k]);
      if (v.every((i) => m.positions[i * 3 + 1] === m.positions[v[0] * 3 + 1])) v.forEach((i) => flat.add(key(i)));
    }
    let walls = 0;
    for (let i = 0; i < m.positions.length / 3; i++) {
      if (m.positions[i * 3 + 1] === 0) continue;
      walls++;
      expect(flat.has(key(i))).toBe(true);
    }
    expect(walls).toBeGreaterThan(20);
  });

  it('follows the outlines of a big picture without thinning it out', () => {
    const w = 600;
    const h = 300;
    const hm = makeHeightMap(w, h, Array.from({ length: w * h }, (_, i) => Number(Math.hypot((i % w) - 300, Math.floor(i / w) - 150) < 100)), [
      [band('cyan', 0.4)],
      [band('cyan', 1)],
    ], 0.2);
    const m = relief(hm);
    expect(m.positions.length / 3).toBeLessThan(2000);
    const edge = (100 / 600) * m.size[0];
    expect(topAt(m, edge - 0.02, 0)!.y).toBeGreaterThan(topAt(m, edge + 0.02, 0)!.y);
  });

  it('reports its outer size', () => {
    const m = relief(makeHeightMap(3, 2, [0, 1, 0, 1, 0, 1], [[band('cyan', 0.4)], [band('cyan', 1)]]));
    const extent = [0, 2, 1].map((axis) => {
      const along = Array.from(m.positions).filter((_, i) => i % 3 === axis);
      return Math.max(...along) - Math.min(...along);
    });
    m.size.forEach((s, i) => expect(s).toBeCloseTo(extent[i], 5));
  });
});

describe('fitDistance', () => {
  // 1 = on the edge of the canvas
  function reach(size: ReliefMesh['size'], aspect: number, from: [number, number, number], floor: number): number {
    const camera = new THREE.PerspectiveCamera(FOV, aspect);
    camera.position.set(...from).setLength(fitDistance({ size, floor }, from, aspect));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const [w, d, h] = size;
    const corners = [-w / 2, w / 2].flatMap((x) =>
      [-d / 2, d / 2].flatMap((z) => [floor, floor + h].map((y) => new THREE.Vector3(x, y, z).project(camera))),
    );
    return Math.max(...corners.flatMap((p) => [Math.abs(p.x), Math.abs(p.y)]));
  }

  const desktop = 634 / 440;
  const phone = 332 / 280;

  it.each([
    ['square', [8, 8, 0.6]],
    ['landscape', [8, 5.333, 0.6]],
    ['portrait', [5.333, 8, 0.6]],
    ['strip', [8, 0.8, 0.6]],
    ['tall relief', [8, 8, 3]],
  ] as [string, ReliefMesh['size']][])('frames a %s print without wasting the canvas', (_, size) => {
    for (const aspect of [desktop, phone, 0.7]) {
      expect(reach(size, aspect, [6, 6, 6], 0)).toBeLessThan(0.97);
      expect(reach(size, aspect, [6, 6, 6], 0)).toBeGreaterThan(0.85);
    }
  });

  it.each([
    ['cube', [4.6, 4.6, 4.6]],
    ['tower', [1, 1, 7.9]],
    ['plate', [5.6, 5.6, 0.4]],
  ] as [string, ReliefMesh['size']][])('frames a %s standing on the plate', (_, size) => {
    for (const aspect of [desktop, phone]) {
      const r = reach(size, aspect, [7, 4.5, 8], -size[2] / 2);
      expect(r).toBeLessThan(0.97);
      expect(r).toBeGreaterThan(0.85);
    }
  });
});
