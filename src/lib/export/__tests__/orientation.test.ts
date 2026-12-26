import { describe, expect, it } from 'vitest';
import type { Filament } from '../../color/mixing';
import { buildMultiRegion3Mf } from '../threeMfMulti';
import { buildStl } from '../stlExport';
import { thumbnailPixels } from '../thumbnail';
import { cellBoxes, makeHeightMap, read3mf, readStl, signedVolume, stlVolume } from './meshProbe';

function fil(id: string, r: number, g: number, b: number): Filament {
  return { id, name: id, brand: 'test', color: { r, g, b }, td: 1, hex: '#000000' };
}

const filaments = new Map<string, Filament>([
  ['white', fil('white', 1, 1, 1)],
  ['cyan', fil('cyan', 0, 0.53, 0.84)],
]);

const hm = makeHeightMap(2, 2, [0, 1, 2, 3], [1, 2, 3, 4].map((k) => [
  { filamentId: 'white', thickness: 0.6 },
  { filamentId: 'cyan', thickness: 0.08 * k },
]));

function cyanBoxes(printFlipped: boolean) {
  const { parts } = read3mf(buildMultiRegion3Mf({
    heightMap: hm,
    filaments,
    amsSlots: ['white', 'cyan', null, null],
    baseFilamentId: 'white',
    printFlipped,
  }));
  return { parts, cyan: cellBoxes(parts.find((p) => p.label === 'cyan')!, 10) };
}

describe('image export orientation', () => {
  it('3MF puts cell (0,0) at max Y, X unchanged, when read from above', () => {
    const { cyan } = cyanBoxes(false);
    const c00 = cyan.find((b) => Math.abs(b.z1 - 0.68) < 1e-4)!;
    const c10 = cyan.find((b) => Math.abs(b.z1 - 0.76) < 1e-4)!;
    expect([c00.x0, c00.x1, c00.y0, c00.y1]).toEqual([0, 10, 10, 20]);
    expect([c10.x0, c10.x1, c10.y0, c10.y1]).toEqual([10, 20, 10, 20]);
  });

  it('3MF keeps cell (0,0) at min Y when printFlipped', () => {
    const { cyan } = cyanBoxes(true);
    const c00 = cyan.find((b) => Math.abs(b.z1 - 0.08) < 1e-4)!;
    const c10 = cyan.find((b) => Math.abs(b.z1 - 0.16) < 1e-4)!;
    expect([c00.x0, c00.x1, c00.y0, c00.y1]).toEqual([0, 10, 0, 10]);
    expect([c10.x0, c10.x1, c10.y0, c10.y1]).toEqual([10, 20, 0, 10]);
  });

  it('STL with the default viewFrom agrees with the 3MF', () => {
    const tops = readStl(buildStl(hm)).filter((t) => t.n[2] === 1);
    const c00 = tops.filter((t) => Math.abs(t.v[0][2] - 0.68) < 1e-4).flatMap((t) => t.v);
    expect(Math.min(...c00.map((v) => v[0]))).toBe(0);
    expect(Math.max(...c00.map((v) => v[0]))).toBe(10);
    expect(Math.min(...c00.map((v) => v[1]))).toBe(10);
    expect(Math.max(...c00.map((v) => v[1]))).toBe(20);
  });

  it("STL viewFrom 'bottom' matches the flipped 3MF", () => {
    const tops = readStl(buildStl(hm, { viewFrom: 'bottom' })).filter((t) => t.n[2] === 1);
    const c00 = tops.filter((t) => Math.abs(t.v[0][2] - 0.68) < 1e-4).flatMap((t) => t.v);
    expect(Math.max(...c00.map((v) => v[1]))).toBe(10);
  });

  it('has positive signed volume for the STL and every 3MF part', () => {
    for (const flipped of [false, true]) {
      const { parts } = cyanBoxes(flipped);
      expect(parts.length).toBe(2);
      for (const p of parts) expect(signedVolume(p.vertices, p.triangles)).toBeGreaterThan(0);
      const white = parts.find((p) => p.label === 'white')!;
      expect(signedVolume(white.vertices, white.triangles)).toBeCloseTo(0.6 * 400, 3);
    }
    for (const viewFrom of ['top', 'bottom'] as const) {
      // (0.68 + 0.76 + 0.84 + 0.92) × 100 mm²
      expect(stlVolume(readStl(buildStl(hm, { viewFrom })))).toBeCloseTo(320, 2);
    }
  });

  it('thumbnail draws image row 0 on top, like the 3MF seen from above', () => {
    const px = thumbnailPixels(hm, hm.binRecipes);
    const p0 = hm.binRecipes.get('bin_0')!.predicted;
    const p2 = hm.binRecipes.get('bin_2')!.predicted;
    expect(Array.from(px.slice(0, 4))).toEqual([p0.r, p0.g, p0.b].map((c) => Math.round(c * 255)).concat(255));
    expect(Array.from(px.slice(8, 11))).toEqual([p2.r, p2.g, p2.b].map((c) => Math.round(c * 255)));
  });
});
