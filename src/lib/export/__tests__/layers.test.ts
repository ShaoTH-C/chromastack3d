import { describe, expect, it } from 'vitest';
import type { Filament, Layer } from '../../color/mixing';
import { buildStl } from '../stlExport';
import { buildThreeMf } from '../threeMf';
import { buildMultiRegion3Mf } from '../threeMfMulti';
import { cellBoxes, makeHeightMap, read3mf, readStl, seeded, stlVolume } from './meshProbe';

function fil(id: string, r: number, g: number, b: number): Filament {
  return { id, name: id, brand: 'test', color: { r, g, b }, td: 1, hex: '#000000' };
}

const loaded = {
  filaments: new Map<string, Filament>([
    ['W', fil('W', 1, 1, 1)],
    ['C', fil('C', 0, 0.53, 0.84)],
    ['M', fil('M', 0.93, 0, 0.55)],
    ['Y', fil('Y', 0.96, 0.93, 0.16)],
  ]),
  amsSlots: ['W', 'C', 'M', 'Y'],
  baseFilamentId: 'W',
};

// 'W.6 M.16' = white 0.6 mm, magenta 0.16 mm on top
const stack = (s: string): Layer[] =>
  s.split(' ').map((t) => ({ filamentId: t[0], thickness: Number(t.slice(1)) }));

const WMWCW = stack('W.6 M.16 W.08 C.24 W.16');
const WHITE_ON_WHITE = stack('W.6 W.16 Y.08');
const recipes = [WMWCW, stack('W.6 M.16 W.24'), WHITE_ON_WHITE, stack('W.6'), []];

const W = 7;
const H = 6;
const LAYER = 0.04;
const LAYERS = 45;

function randomImages(count: number) {
  const rand = seeded(3);
  return Array.from({ length: count }, () => {
    const cells = Array.from({ length: W * H }, () => Math.floor(rand() * recipes.length));
    const mask = cells.map(() => (rand() < 0.15 ? 0 : 1));
    return { cells, mask, heightMap: makeHeightMap(W, H, cells, recipes, 1, mask, 3) };
  });
}

function printedAt(z: number, layers: Layer[], flipped: boolean, capMm: number): string {
  let top = 0;
  for (const l of flipped ? [...layers].reverse() : layers) {
    top += l.thickness;
    if (z < top) return l.filamentId;
  }
  return layers.length > 0 && z < top + capMm ? 'W (WhiteTop)' : '';
}

describe('image export, layer by layer', () => {
  it.each([
    { printFlipped: false, addWhiteTop: false },
    { printFlipped: true, addWhiteTop: false },
    { printFlipped: false, addWhiteTop: true },
    { printFlipped: true, addWhiteTop: true },
  ])('the 3MF prints the column of every cell (flipped $printFlipped, cap $addWhiteTop)', (mode) => {
    for (const { cells, mask, heightMap } of randomImages(5)) {
      const { parts } = read3mf(
        buildMultiRegion3Mf({ ...loaded, ...mode, heightMap }),
      );
      const printed = new Array<string>(LAYERS * H * W).fill('');
      for (const p of parts) {
        for (const b of cellBoxes(p, 1)) {
          for (let k = Math.round(b.z0 / LAYER); k < Math.round(b.z1 / LAYER); k++) {
            for (let row = b.y0; row < b.y1; row++) {
              for (let x = b.x0; x < b.x1; x++) printed[(k * H + row) * W + x] += p.label;
            }
          }
        }
      }
      const wanted = printed.map((_, j) => {
        const row = Math.floor(j / W) % H;
        const i = (mode.printFlipped ? row : H - 1 - row) * W + (j % W);
        const z = (Math.floor(j / (W * H)) + 0.5) * LAYER;
        if (!mask[i]) return '';
        return printedAt(z, recipes[cells[i]], mode.printFlipped, mode.addWhiteTop ? 0.4 : 0);
      });
      expect(printed).toEqual(wanted);
    }
  });

  it('the STL encloses the volume of its columns', () => {
    for (const { cells, mask, heightMap } of randomImages(5)) {
      const volume = cells.reduce(
        (sum, bin, i) => sum + (mask[i] ? recipes[bin].reduce((h, l) => h + l.thickness, 0) : 0),
        0,
      );
      expect(stlVolume(readStl(buildStl(heightMap)))).toBeCloseTo(volume, 3);
    }
  });
});

describe('one filament several times in a column', () => {
  it.each([
    {
      name: 'W M W C W',
      layers: WMWCW,
      bands: [['W', 0, 0.6], ['M', 0.6, 0.76], ['W', 0.76, 0.84], ['C', 0.84, 1.08], ['W', 1.08, 1.24]],
    },
    {
      name: 'white on a white base',
      layers: WHITE_ON_WHITE,
      bands: [['W', 0, 0.6], ['W', 0.6, 0.76], ['Y', 0.76, 0.84]],
    },
  ])('$name: bands meet without gap or overlap', ({ layers, bands }) => {
    const image = read3mf(
      buildMultiRegion3Mf({ ...loaded, heightMap: makeHeightMap(1, 1, [0], [layers]) }),
    );
    const imageBands = image.parts.flatMap((p) => cellBoxes(p, 10).map((b) => ({ id: p.label, ...b })));
    imageBands.sort((a, b) => a.z0 - b.z0);
    expect(imageBands.map((b) => [b.id, b.z0, b.z1])).toEqual(bands);

    const swatch = read3mf(buildThreeMf({ ...loaded, layers }));
    const swatchBands = swatch.parts.map((p) => {
      const zs = p.vertices.filter((_, i) => i % 3 === 2);
      return [p.label.split(' ')[1], Math.min(...zs), Math.max(...zs)];
    });
    expect(swatchBands).toEqual(bands);
  });
});
