import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import type { QuantizedImage, BatchBinRecipe } from '../../image/contract';
import type { Filament, Layer } from '../../color/mixing';
import { buildThreeMf } from '../threeMf';
import { buildMultiRegion3Mf } from '../threeMfMulti';
import { buildHeightMap } from '../heightmap';
import { cellBoxes, makeHeightMap, maxZ, read3mf, signedVolume } from './meshProbe';

function fil(id: string, r: number, g: number, b: number, td = 1, name?: string): Filament {
  return {
    id,
    name: name ?? id,
    brand: 'test',
    color: { r, g, b },
    td,
    hex: '#000000',
  };
}

function readModelXml(bytes: Uint8Array): string {
  const entries = unzipSync(bytes);
  return strFromU8(entries['3D/3dmodel.model']);
}

function readSettingsXml(bytes: Uint8Array): string {
  const entries = unzipSync(bytes);
  return strFromU8(entries['Metadata/model_settings.config']);
}

function vertexZs(xml: string): number[] {
  const re = /<vertex [^>]*z="([-\d.]+)"/g;
  const zs: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) zs.push(parseFloat(m[1]));
  return zs;
}

function extruderOfLabel(settings: string, label: RegExp): string | undefined {
  const re = new RegExp(`value="${label.source}"\\/>\\s*<metadata key="extruder" type="string" value="(\\d+)"`);
  return settings.match(re)?.[1];
}

describe('buildThreeMf · Bambu CMYK Lithophane', () => {
  const layers: Layer[] = [
    { filamentId: 'cyan', thickness: 0.2 },
    { filamentId: 'mag', thickness: 0.12 },
    { filamentId: 'yel', thickness: 0.08 },
  ];
  const filaments = new Map<string, Filament>([
    ['cyan', fil('cyan', 0, 0.5, 0.8, 1.6)],
    ['mag', fil('mag', 0.9, 0, 0.55, 1.4)],
    ['yel', fil('yel', 0.95, 0.93, 0.16, 2.4)],
    ['white', fil('white', 1, 1, 1, 1.8, 'PLA Basic White')],
  ]);
  const amsSlots = ['cyan', 'mag', 'yel', 'white'];

  it('default (no flip, no white-top) preserves legacy behavior', () => {
    const baseline = buildThreeMf({
      layers,
      filaments,
      amsSlots,
      baseFilamentId: null,
    });
    const explicit = buildThreeMf({
      layers,
      filaments,
      amsSlots,
      baseFilamentId: null,
      printFlipped: false,
      addWhiteTop: false,
    });
    expect(readModelXml(baseline)).toBe(readModelXml(explicit));
    expect(readSettingsXml(baseline)).toBe(readSettingsXml(explicit));
  });

  it('printFlipped reverses layer order in resulting parts', () => {
    const fwd = buildThreeMf({ layers, filaments, amsSlots, baseFilamentId: null });
    const flip = buildThreeMf({
      layers,
      filaments,
      amsSlots,
      baseFilamentId: null,
      printFlipped: true,
    });
    const fwdXml = readSettingsXml(fwd);
    const flipXml = readSettingsXml(flip);
    const fwdNames = [...fwdXml.matchAll(/value="L\d+ ([a-z]+)"/g)].map((m) => m[1]);
    const flipNames = [...flipXml.matchAll(/value="L\d+ ([a-z]+)"/g)].map((m) => m[1]);
    expect(fwdNames).toEqual(['cyan', 'mag', 'yel']);
    expect(flipNames).toEqual(['yel', 'mag', 'cyan']);
  });

  it('addWhiteTop caps with white on its real AMS slot', () => {
    for (const [slots, ext] of [
      [amsSlots, '4'],
      [['white', 'cyan', 'mag', 'yel'], '1'],
    ] as const) {
      const out = buildThreeMf({
        layers,
        filaments,
        amsSlots: [...slots],
        baseFilamentId: null,
        addWhiteTop: true,
        whiteTopThickness: 0.4,
      });
      expect(extruderOfLabel(readSettingsXml(out), /WhiteTop[^"]*/)).toBe(ext);
    }
  });

  it('addWhiteTop with no white loaded writes no cap', () => {
    const out = buildThreeMf({
      layers,
      filaments,
      amsSlots: ['cyan', 'mag', 'yel', null],
      baseFilamentId: null,
      addWhiteTop: true,
    });
    expect(readSettingsXml(out)).not.toContain('WhiteTop');
    expect(Math.max(...vertexZs(readModelXml(out)))).toBeCloseTo(0.4, 3);
  });

  it('combined flip + white-top puts white at the highest Z in the mesh', () => {
    const out = buildThreeMf({
      layers,
      filaments,
      amsSlots,
      baseFilamentId: null,
      printFlipped: true,
      addWhiteTop: true,
      whiteTopThickness: 0.4,
    });
    const model = readModelXml(out);
    const zs = vertexZs(model);
    const maxZ = Math.max(...zs);
    expect(maxZ).toBeCloseTo(0.8, 3);
    const whiteObjMatch = model.match(/<object id="(\d+)"[^>]*>\s*<metadata name="name" value="White_Top"\/>\s*<mesh>\s*<vertices>([\s\S]*?)<\/vertices>/);
    expect(whiteObjMatch).not.toBeNull();
    const whiteVerts = whiteObjMatch![2];
    const whiteZs = [...whiteVerts.matchAll(/z="([-\d.]+)"/g)].map((m) => parseFloat(m[1]));
    const whiteMinZ = Math.min(...whiteZs);
    const whiteMaxZ = Math.max(...whiteZs);
    expect(whiteMinZ).toBeCloseTo(0.4, 3);
    expect(whiteMaxZ).toBeCloseTo(0.8, 3);
  });

  it('honors whiteTopThickness override', () => {
    const out = buildThreeMf({
      layers,
      filaments,
      amsSlots,
      baseFilamentId: null,
      addWhiteTop: true,
      whiteTopThickness: 0.8,
    });
    const model = readModelXml(out);
    const maxZ = Math.max(...vertexZs(model));
    expect(maxZ).toBeCloseTo(1.2, 3);
  });

  it('backward compat: existing callers without new opts behave identically', () => {
    const legacy = buildThreeMf({
      layers,
      filaments,
      amsSlots,
      baseFilamentId: null,
      diameter: 40,
      name: 'test',
    });
    const settings = readSettingsXml(legacy);
    expect(settings).not.toContain('WhiteTop');
    const names = [...settings.matchAll(/value="L\d+ ([a-z]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(['cyan', 'mag', 'yel']);
  });
});

describe('buildThreeMf · extruders and slicer settings', () => {
  const filaments = new Map<string, Filament>([
    ['W', fil('W', 1, 1, 1)],
    ['C', fil('C', 0, 0.53, 0.84)],
    ['M', fil('M', 0.93, 0, 0.55)],
    ['Y', fil('Y', 0.96, 0.93, 0.16)],
    ['K', fil('K', 0, 0, 0)],
  ]);
  const layers: Layer[] = [
    { filamentId: 'W', thickness: 0.6 },
    { filamentId: 'C', thickness: 0.16 },
    { filamentId: 'M', thickness: 0.24 },
  ];
  const extruders = (bytes: Uint8Array) =>
    read3mf(bytes).parts.map((p) => [p.label.split(' ')[1], p.extruder]);

  it('W/C/M/Y with a white base maps slot i to extruder i+1', () => {
    const out = buildThreeMf({ layers, filaments, amsSlots: ['W', 'C', 'M', 'Y'], baseFilamentId: 'W' });
    expect(extruders(out)).toEqual([['W', 1], ['C', 2], ['M', 3]]);
  });

  it('legacy C/M/Y/K with a white base puts white on extruder 5, not 1', () => {
    const out = buildThreeMf({ layers, filaments, amsSlots: ['C', 'M', 'Y', 'K'], baseFilamentId: 'W' });
    expect(extruders(out)).toEqual([['W', 5], ['C', 1], ['M', 2]]);
  });

  it('pins layer height and solid infill, and writes no README', () => {
    const { settings, entries } = read3mf(
      buildThreeMf({ layers, filaments, amsSlots: ['W', 'C', 'M', 'Y'], baseFilamentId: 'W' }),
    );
    expect(settings).toContain('<metadata key="layer_height" type="string" value="0.08"/>');
    expect(settings).toContain('<metadata key="sparse_infill_density" type="string" value="100%"/>');
    expect(settings).toContain('<metadata key="sparse_infill_pattern" type="string" value="zig-zag"/>');
    expect(Object.keys(entries).sort()).toEqual([
      '3D/3dmodel.model',
      'Metadata/model_settings.config',
      '[Content_Types].xml',
      '_rels/.rels',
    ]);
  });

  it('every cylinder part has positive volume', () => {
    const { parts } = read3mf(
      buildThreeMf({ layers, filaments, amsSlots: ['W', 'C', 'M', 'Y'], baseFilamentId: 'W', addWhiteTop: true }),
    );
    expect(parts).toHaveLength(4);
    for (const p of parts) expect(signedVolume(p.vertices, p.triangles)).toBeGreaterThan(0);
  });
});

describe('buildMultiRegion3Mf · Bambu CMYK Lithophane', () => {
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
        { filamentId: 'filB', thickness: 0.1 },
      ],
      predicted: { r: 0.9, g: 0.1, b: 0.1 },
      deltaE: 1.2,
      totalHeight: 0.3,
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
  const filaments = new Map<string, Filament>([
    ['filA', fil('filA', 1, 0, 0)],
    ['filB', fil('filB', 0, 0, 1)],
    ['white', fil('white', 1, 1, 1, 1.8, 'White')],
  ]);

  it("addWhiteTop caps every column on white's slot, tallest + cap on top", () => {
    const q = makeQuantized2x2();
    const hm = buildHeightMap(q, makeRecipes(), 2, 2);
    const out = buildMultiRegion3Mf({
      heightMap: hm,
      filaments,
      amsSlots: ['filA', 'filB', null, 'white'],
      baseFilamentId: null,
      addWhiteTop: true,
      whiteTopThickness: 0.4,
    });
    expect(extruderOfLabel(readSettingsXml(out), /[^"]*WhiteTop[^"]*/)).toBe('4');
    expect(Math.max(...vertexZs(readModelXml(out)))).toBeCloseTo(0.7, 3);
  });

  it('printFlipped reverses per-pixel column color order', () => {
    const q = makeQuantized2x2();
    const hm = buildHeightMap(q, makeRecipes(), 2, 2);
    const fwd = buildMultiRegion3Mf({
      heightMap: hm,
      filaments,
      amsSlots: ['filA', 'filB', null, 'white'],
      baseFilamentId: null,
    });
    const flip = buildMultiRegion3Mf({
      heightMap: hm,
      filaments,
      amsSlots: ['filA', 'filB', null, 'white'],
      baseFilamentId: null,
      printFlipped: true,
    });
    const filA = (bytes: Uint8Array) => cellBoxes(read3mf(bytes).parts.find((p) => p.label === 'filA')!, 1);
    expect(filA(fwd).map((b) => [b.z0, b.z1])).toEqual([[0, 0.2], [0, 0.2]]);
    expect(filA(flip).map((b) => [b.z0, b.z1])).toEqual([[0.1, 0.3], [0.1, 0.3]]);
  });
});

describe('buildMultiRegion3Mf · lithophane preset geometry', () => {
  const W = 4;
  const H = 3;
  const cells = [0, 0, 1, 1, 2, 0, 1, 3, 2, 2, 2, 1];
  const mask = [1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1];
  const recipes: Layer[][] = [
    [{ filamentId: 'W', thickness: 0.6 }, { filamentId: 'C', thickness: 0.16 }, { filamentId: 'M', thickness: 0.08 }],
    [{ filamentId: 'W', thickness: 0.6 }, { filamentId: 'Y', thickness: 0.32 }],
    [{ filamentId: 'W', thickness: 0.6 }, { filamentId: 'M', thickness: 0.24 }, { filamentId: 'C', thickness: 0.4 }],
    [],
  ];
  const tops = recipes.map((r) => r.reduce((s, l) => s + l.thickness, 0));
  const filaments = new Map<string, Filament>([
    ['W', fil('W', 1, 1, 1)],
    ['C', fil('C', 0, 0.53, 0.84)],
    ['M', fil('M', 0.93, 0, 0.55)],
    ['Y', fil('Y', 0.96, 0.93, 0.16)],
  ]);
  const hm = makeHeightMap(W, H, cells, recipes, 1, mask, 3);

  function litho(printFlipped: boolean, amsSlots = ['C', 'M', 'Y', 'W']) {
    return read3mf(buildMultiRegion3Mf({
      heightMap: hm,
      filaments,
      amsSlots,
      baseFilamentId: 'W',
      printFlipped,
      addWhiteTop: true,
      whiteTopThickness: 0.4,
    }));
  }

  function cellAt(x: number, y: number, printFlipped: boolean): number {
    const row = Math.floor(y);
    return (printFlipped ? row : H - 1 - row) * W + Math.floor(x);
  }

  for (const printFlipped of [true, false]) {
    it(`every cap box sits on its column top (printFlipped=${printFlipped})`, () => {
      const cap = litho(printFlipped).parts.find((p) => p.label.includes('WhiteTop'))!;
      const capped = new Set<number>();
      for (const b of cellBoxes(cap, 1)) {
        expect(b.z1 - b.z0).toBeCloseTo(0.4, 6);
        for (let y = b.y0 + 0.5; y < b.y1; y++) {
          for (let x = b.x0 + 0.5; x < b.x1; x++) {
            const i = cellAt(x, y, printFlipped);
            expect(b.z0).toBeCloseTo(tops[cells[i]], 6);
            capped.add(i);
          }
        }
      }
      const printed = cells.flatMap((bin, i) => (mask[i] && tops[bin] > 0 ? [i] : []));
      expect([...capped].sort((a, b) => a - b)).toEqual(printed);
    });
  }

  it("prints the cap on white's real extruder and counts it in max Z", () => {
    for (const [slots, ext] of [
      [['C', 'M', 'Y', 'W'], 4],
      [['W', 'C', 'M', 'Y'], 1],
    ] as const) {
      const { parts } = litho(true, [...slots]);
      const cap = parts.find((p) => p.label.includes('WhiteTop'))!;
      const base = parts.find((p) => p.label === 'W')!;
      expect(cap.extruder).toBe(ext);
      expect(base.extruder).toBe(ext);
      expect(Math.max(...parts.map((p) => maxZ(p.vertices)))).toBeCloseTo(1.24 + 0.4, 4);
    }
  });

  it('flipped base lands under the cap and keeps its volume', () => {
    const { parts } = litho(true);
    const base = parts.find((p) => p.label === 'W')!;
    expect(signedVolume(base.vertices, base.triangles)).toBeCloseTo(0.6 * 10, 4);
    for (const b of cellBoxes(base, 1)) expect(b.z0).toBeGreaterThan(0);
    for (const p of parts) expect(signedVolume(p.vertices, p.triangles)).toBeGreaterThan(0);
  });
});
