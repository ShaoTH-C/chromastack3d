import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import type { QuantizedImage, BatchBinRecipe } from '../../image/contract';
import type { Filament } from '../../color/mixing';
import { buildHeightMap, binHeight, hasShape } from '../heightmap';
import { buildStl } from '../stlExport';
import { buildMultiRegion3Mf } from '../threeMfMulti';
import { thumbnailPixels } from '../thumbnail';
import { planPrint, stacksFromHeightMap } from '../printPlan';
import { cellBoxes, makeHeightMap, maxZ, read3mf, readStl, signedVolume, stlVolume, type StlTri } from './meshProbe';

function makeFilament(id: string, r: number, g: number, b: number, td = 1): Filament {
  return { id, name: id, brand: 'test', color: { r, g, b }, td, hex: '#000000' };
}

function makeQuantized2x2(): QuantizedImage {
  const pixelToBin = new Uint16Array([0, 1, 1, 0]);
  return {
    width: 2,
    height: 2,
    bins: [
      { id: 'bin_0', color: { r: 1, g: 0, b: 0 }, hex: '#ff0000', weight: 0.5, pixelCount: 2 },
      { id: 'bin_1', color: { r: 0, g: 0, b: 1 }, hex: '#0000ff', weight: 0.5, pixelCount: 2 },
    ],
    pixelToBin,
    originalRgba: new Uint8ClampedArray(2 * 2 * 4),
  };
}

function makeRecipes(): Map<string, BatchBinRecipe> {
  const map = new Map<string, BatchBinRecipe>();
  map.set('bin_0', {
    binId: 'bin_0',
    layers: [
      { filamentId: 'filA', thickness: 0.2 },
      { filamentId: 'filA', thickness: 0.2 },
    ],
    predicted: { r: 0.9, g: 0.1, b: 0.1 },
    deltaE: 1.2,
    totalHeight: 0.4,
  });
  map.set('bin_1', {
    binId: 'bin_1',
    layers: [{ filamentId: 'filB', thickness: 0.2 }],
    predicted: { r: 0.1, g: 0.1, b: 0.9 },
    deltaE: 1.5,
    totalHeight: 0.2,
  });
  return map;
}

describe('buildHeightMap', () => {
  it('threads quantized image + recipes + physical size into a HeightMap', () => {
    const q = makeQuantized2x2();
    const recipes = makeRecipes();
    const hm = buildHeightMap(q, recipes, 100, 50);
    expect(hm.width).toBe(2);
    expect(hm.height).toBe(2);
    expect(hm.physicalWidth).toBe(100);
    expect(hm.physicalHeight).toBe(50);
    expect(hm.pixelToBin).toBe(q.pixelToBin);
    expect(hm.binRecipes).toBe(recipes);
  });

  it('passes the alpha mask through', () => {
    const q = { ...makeQuantized2x2(), alphaMask: new Uint8Array([1, 0, 1, 1]) };
    expect(buildHeightMap(q, makeRecipes(), 2, 2).alphaMask).toBe(q.alphaMask);
  });

  it('binHeight sums recipe thicknesses and returns 0 for unknown bins', () => {
    const recipes = makeRecipes();
    expect(binHeight('bin_0', recipes)).toBeCloseTo(0.4, 10);
    expect(binHeight('bin_1', recipes)).toBeCloseTo(0.2, 10);
    expect(binHeight('bin_404', recipes)).toBe(0);
  });

  it('binHeight skips layers that print nothing, like the exporters', () => {
    const recipes = makeRecipes();
    recipes.get('bin_1')!.layers.push({ filamentId: 'filA', thickness: 0 });
    expect(binHeight('bin_1', recipes)).toBeCloseTo(0.2, 10);
  });

  it('hasShape tells a relief or a cut-out from a plain slab', () => {
    const a = [{ filamentId: 'a', thickness: 0.4 }];
    const mixed = [{ filamentId: 'a', thickness: 0.32 }, { filamentId: 'b', thickness: 0.08 }];
    expect(hasShape(makeHeightMap(2, 1, [0, 1], [a, mixed]))).toBe(false);
    expect(hasShape(makeHeightMap(2, 1, [0, 1], [a, mixed], 10, [1, 1]))).toBe(false);
    expect(hasShape(makeHeightMap(2, 1, [0, 1], [a, mixed], 10, [1, 0]))).toBe(true);
    expect(hasShape(makeHeightMap(2, 1, [0, 1], [a, [...mixed, ...a]]))).toBe(true);
  });
});

describe('buildStl', () => {
  it('produces a binary STL with a consistent header and triangle count', () => {
    const q = makeQuantized2x2();
    const hm = buildHeightMap(q, makeRecipes(), 2, 2);
    const stl = buildStl(hm);
    expect(stl.length).toBeGreaterThan(84);
    const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    const triCount = dv.getUint32(80, true);
    expect(triCount).toBeGreaterThan(0);
    expect(stl.length).toBe(84 + triCount * 50);
  });

  it('respects physical size: vertex coordinates fit inside the requested bounds', () => {
    const q = makeQuantized2x2();
    const hm = buildHeightMap(q, makeRecipes(), 4, 4);
    const stl = buildStl(hm);
    const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    const triCount = dv.getUint32(80, true);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let off = 84;
    for (let i = 0; i < triCount; i++) {
      off += 12;
      for (let v = 0; v < 3; v++) {
        const x = dv.getFloat32(off, true); off += 4;
        const y = dv.getFloat32(off, true); off += 4;
        const z = dv.getFloat32(off, true); off += 4;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      off += 2;
    }
    expect(minX).toBeCloseTo(0, 5);
    expect(maxX).toBeCloseTo(4, 5);
    expect(minY).toBeCloseTo(0, 5);
    expect(maxY).toBeCloseTo(4, 5);
    expect(minZ).toBeCloseTo(0, 5);
    expect(maxZ).toBeCloseTo(0.4, 5);
  });

  it('returns a non-degenerate STL for a uniform heightmap (single quad merge)', () => {
    const pixelToBin = new Uint16Array([0, 0, 0, 0]);
    const q: QuantizedImage = {
      width: 2, height: 2,
      bins: [{ id: 'bin_0', color: { r: 0, g: 0, b: 0 }, hex: '#000', weight: 1, pixelCount: 4 }],
      pixelToBin,
      originalRgba: new Uint8ClampedArray(16),
    };
    const hm = buildHeightMap(q, makeRecipes(), 2, 2);
    const stl = buildStl(hm);
    const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    const triCount = dv.getUint32(80, true);
    // 2 on top, 2 below, 8 for the walls
    expect(triCount).toBe(12);
  });
});

describe('buildMultiRegion3Mf', () => {
  it('produces a zip with the canonical 3MF entries', () => {
    const q = makeQuantized2x2();
    const hm = buildHeightMap(q, makeRecipes(), 2, 2);
    const filaments = new Map<string, Filament>([
      ['filA', makeFilament('filA', 1, 0, 0)],
      ['filB', makeFilament('filB', 0, 0, 1)],
    ]);
    const bytes = buildMultiRegion3Mf({
      heightMap: hm,
      filaments,
      amsSlots: ['filA', 'filB', null, null],
      baseFilamentId: null,
    });
    const entries = unzipSync(bytes);
    expect(Object.keys(entries).sort()).toEqual([
      '3D/3dmodel.model',
      'Metadata/model_settings.config',
      '[Content_Types].xml',
      '_rels/.rels',
    ]);
    const model = strFromU8(entries['3D/3dmodel.model']);
    expect(model).toContain('<model');
    expect(model).toContain('<build>');
    const settings = strFromU8(entries['Metadata/model_settings.config']);
    expect(settings).toContain('extruder');
  });

  it('includes the thumbnail and a relationship when thumbnailPng is provided', () => {
    const q = makeQuantized2x2();
    const hm = buildHeightMap(q, makeRecipes(), 2, 2);
    const filaments = new Map<string, Filament>([
      ['filA', makeFilament('filA', 1, 0, 0)],
      ['filB', makeFilament('filB', 0, 0, 1)],
    ]);
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const bytes = buildMultiRegion3Mf({
      heightMap: hm,
      filaments,
      amsSlots: ['filA', 'filB', null, null],
      baseFilamentId: null,
      thumbnailPng: fakePng,
    });
    const entries = unzipSync(bytes);
    expect(entries['Metadata/plate_1.png']).toBeDefined();
    expect(Array.from(entries['Metadata/plate_1.png'])).toEqual(Array.from(fakePng));
    const rels = strFromU8(entries['_rels/.rels']);
    expect(rels).toContain('plate_1.png');
  });

  it('emits a separate part per filament slot used in the heightmap', () => {
    const q = makeQuantized2x2();
    const hm = buildHeightMap(q, makeRecipes(), 2, 2);
    const filaments = new Map<string, Filament>([
      ['filA', makeFilament('filA', 1, 0, 0)],
      ['filB', makeFilament('filB', 0, 0, 1)],
    ]);
    const bytes = buildMultiRegion3Mf({
      heightMap: hm,
      filaments,
      amsSlots: ['filA', 'filB', null, null],
      baseFilamentId: null,
    });
    const entries = unzipSync(bytes);
    const model = strFromU8(entries['3D/3dmodel.model']);
    expect(model).toContain('id="2"');
    expect(model).toContain('id="3"');
  });
});

const W4 = 4;
const H3 = 3;
const CELLS = [0, 0, 1, 1, 0, 2, 2, 1, 1, 1, 0, 0];
const MASK = [1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1];
const RECIPES = [
  [
    { filamentId: 'white', thickness: 0.6 },
    { filamentId: 'cyan', thickness: 0.16 },
    { filamentId: 'magenta', thickness: 0.08 },
  ],
  [
    { filamentId: 'white', thickness: 0.6 },
    { filamentId: 'yellow', thickness: 0.32 },
  ],
  [],
];
const WCMY = ['white', 'cyan', 'magenta', 'yellow'];
const FILS = new Map<string, Filament>([
  ['white', makeFilament('white', 1, 1, 1)],
  ['cyan', makeFilament('cyan', 0, 0.53, 0.84)],
  ['magenta', makeFilament('magenta', 0.93, 0, 0.55)],
  ['yellow', makeFilament('yellow', 0.96, 0.93, 0.16)],
]);
const SETTINGS = { base: { r: 1, g: 1, b: 1 }, layerStep: 0.08 };

function reliefHm(fine = 3) {
  return makeHeightMap(W4, H3, CELLS, RECIPES, 10, MASK, fine);
}

function relief3mf(extra: Partial<Parameters<typeof buildMultiRegion3Mf>[0]> = {}) {
  return read3mf(buildMultiRegion3Mf({
    heightMap: reliefHm(),
    filaments: FILS,
    amsSlots: WCMY,
    baseFilamentId: 'white',
    ...extra,
  }));
}

function centre(x: number, y: number): [number, number] {
  return [(x + 0.5) * 10, (H3 - 1 - y + 0.5) * 10];
}

const holes = CELLS.flatMap((bin, i) =>
  MASK[i] === 0 || bin === 2 ? [centre(i % W4, Math.floor(i / W4))] : [],
);

function covers(t: StlTri, [px, py]: [number, number]): boolean {
  const [a, b, c] = t.v;
  const side = (p: number[], q: number[]) => (q[0] - p[0]) * (py - p[1]) - (q[1] - p[1]) * (px - p[0]);
  const d1 = side(a, b), d2 = side(b, c), d3 = side(c, a);
  return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
}

describe('relief geometry', () => {
  it('writes the base once: no full-footprint slab', () => {
    const { parts } = relief3mf();
    const white = parts.find((p) => p.label === 'white')!;
    expect(signedVolume(white.vertices, white.triangles)).toBeCloseTo(0.6 * 8 * 100, 3);
    for (const b of cellBoxes(white, 10)) {
      expect(b.z0).toBe(0);
      expect(b.z1).toBeCloseTo(0.6, 6);
    }
  });

  it('3MF max Z == STL max Z == tallest recipe', () => {
    const { parts } = relief3mf();
    const z3mf = Math.max(...parts.map((p) => maxZ(p.vertices)));
    const stl = readStl(buildStl(reliefHm()));
    const zStl = Math.max(...stl.flatMap((t) => t.v.map((v) => v[2])));
    expect(z3mf).toBeCloseTo(0.92, 4);
    expect(zStl).toBeCloseTo(0.92, 4);
  });

  it('every part has positive volume that matches the recipes', () => {
    const { parts } = relief3mf();
    const vol = Object.fromEntries(parts.map((p) => [p.label, signedVolume(p.vertices, p.triangles)]));
    expect(vol.cyan).toBeCloseTo(0.16 * 5 * 100, 3);
    expect(vol.magenta).toBeCloseTo(0.08 * 5 * 100, 3);
    expect(vol.yellow).toBeCloseTo(0.32 * 3 * 100, 3);
    expect(stlVolume(readStl(buildStl(reliefHm())))).toBeCloseTo((0.84 * 5 + 0.92 * 3) * 100, 2);
  });

  it('masked and empty-stack cells get no geometry in the 3MF', () => {
    const { parts } = relief3mf();
    for (const p of parts) {
      for (const b of cellBoxes(p, 10)) {
        for (const [x, y] of holes) {
          expect(x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1).toBe(false);
        }
      }
    }
  });

  it('a fully masked image has nothing to print', () => {
    const hm = makeHeightMap(2, 1, [0, 0], RECIPES, 10, [0, 0]);
    expect(() =>
      buildMultiRegion3Mf({ heightMap: hm, filaments: FILS, amsSlots: WCMY, baseFilamentId: 'white' }),
    ).toThrow(/nothing to print/);
    expect(readStl(buildStl(hm))).toHaveLength(0);
  });

  it('empty-stack cells raise emptyColumns and the STL leaves them open', () => {
    const plan = planPrint({
      stacks: stacksFromHeightMap(reliefHm(1)),
      amsSlots: WCMY,
      baseFilamentId: 'white',
      filaments: FILS,
      settings: SETTINGS,
    });
    expect(plan.issues).toContainEqual({ code: 'emptyColumns', severity: 'warn', count: 2 });
    const stl = readStl(buildStl(reliefHm()));
    const flat = stl.filter((t) => t.n[2] !== 0);
    for (const h of holes) expect(flat.some((t) => covers(t, h))).toBe(false);
    const bottomArea = stl
      .filter((t) => t.n[2] === -1)
      .reduce((s, { v: [a, b, c] }) => s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2, 0);
    expect(bottomArea).toBeCloseTo(8 * 100, 3);
  });

  it('thumbnail leaves masked and empty cells transparent', () => {
    const hm = reliefHm(1);
    const px = thumbnailPixels(hm, hm.binRecipes);
    const alpha = Array.from({ length: W4 * H3 }, (_, i) => px[i * 4 + 3]);
    expect(alpha).toEqual(CELLS.map((bin, i) => (MASK[i] && bin !== 2 ? 255 : 0)));
  });
});

describe('relief 3MF slicer settings and extruders', () => {
  it('pins object-level layer height and solid infill', () => {
    const { settings, entries } = relief3mf();
    expect(settings).toMatch(
      /<object id="1">\s*<metadata key="name"[^>]*\/>\s*<metadata key="extruder" type="string" value="1"\/>\s*<metadata key="layer_height" type="string" value="0.08"\/>\s*<metadata key="sparse_infill_density" type="string" value="100%"\/>\s*<metadata key="sparse_infill_pattern" type="string" value="zig-zag"\/>/,
    );
    expect(Object.keys(entries)).not.toContain('Metadata/project_settings.config');
  });

  it('takes layer height and extruders from opts.plan', () => {
    const plan = planPrint({
      stacks: stacksFromHeightMap(reliefHm()),
      amsSlots: ['yellow', 'magenta', 'cyan', 'white'],
      baseFilamentId: 'white',
      filaments: FILS,
      settings: { ...SETTINGS, layerStep: 0.12 },
    });
    const { settings, parts } = relief3mf({ plan });
    expect(settings).toContain('<metadata key="layer_height" type="string" value="0.12"/>');
    expect(Object.fromEntries(parts.map((p) => [p.label, p.extruder]))).toEqual({
      yellow: 1, magenta: 2, cyan: 3, white: 4,
    });
  });

  it('maps AMS slot i to extruder i+1 without a plan', () => {
    const { parts } = relief3mf();
    expect(Object.fromEntries(parts.map((p) => [p.label, p.extruder]))).toEqual({
      white: 1, cyan: 2, magenta: 3, yellow: 4,
    });
  });

  it('refuses a plan that lacks a used filament', () => {
    const plan = planPrint({
      stacks: [{ layers: [{ filamentId: 'white', thickness: 0.6 }], cells: 1 }],
      amsSlots: ['white', null, null, null],
      baseFilamentId: 'white',
      filaments: FILS,
      settings: SETTINGS,
    });
    expect(() => relief3mf({ plan })).toThrow(/no extruder for filament "cyan"/);
  });
});
