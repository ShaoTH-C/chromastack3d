import { describe, expect, it } from 'vitest';
import {
  MAX_GRID_CELLS,
  MERGE_DELTA_E,
  buildPalette,
  gridSize,
  minRegionCells,
  prepareGrid,
  resampleArea,
} from '../prepare';
import type { PaletteBin, QuantizedImage, SourceImage } from '../contract';
import { deltaE2000 } from '../../color/deltaE';
import { rgbToHex, rgbToLab } from '../../color/conversion';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function photo(w: number, h: number, noise = 6, seed = 11): SourceImage {
  const r = rng(seed);
  const amp = noise * 2 * Math.sqrt(3);
  const rgba = new Uint8ClampedArray(w * h * 4);
  const wave = (k: number) => Float64Array.from({ length: w * 2 }, (_, i) => (i % 2 ? Math.cos : Math.sin)((k * (i >> 1)) / w));
  const [a, b, c] = [6, 2, 7].map(wave);
  for (let y = 0; y < h; y++) {
    const v = y / h;
    // sin(ku + p) written out, no trigonometry per pixel
    const [p0, p1, p2] = [1.3 * Math.cos(4 * v), 5 * v, 0.5 - 7 * v + Math.PI / 2];
    const [s0, c0, s1, c1, s2, c2] = [p0, p1, p2].flatMap((p) => [100 * Math.sin(p), 100 * Math.cos(p)]);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = x * 2;
      rgba[i] = 128 + a[u] * c0 + a[u + 1] * s0 + (r() - 0.5) * amp;
      rgba[i + 1] = 128 + b[u] * c1 + b[u + 1] * s1 + (r() - 0.5) * amp;
      rgba[i + 2] = 128 + c[u] * c2 + c[u + 1] * s2 + (r() - 0.5) * amp;
      rgba[i + 3] = 255;
    }
  }
  return { rgba, width: w, height: h };
}

type Paint = (x: number, y: number) => readonly number[] | null;

function paint(w: number, h: number, fn: Paint): SourceImage {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = fn(x, y);
      if (c) rgba.set([c[0], c[1], c[2], 255], (y * w + x) * 4);
    }
  }
  return { rgba, width: w, height: h };
}

function bin(i: number, rgb: readonly number[], pixelCount = 100): PaletteBin {
  const color = { r: rgb[0] / 255, g: rgb[1] / 255, b: rgb[2] / 255 };
  return { id: `bin_${i}`, color, hex: rgbToHex(color), weight: 0, pixelCount };
}

function regions(q: QuantizedImage): { label: number; size: number }[] {
  const { width: w, height: h } = q;
  const label = (p: number) => (q.alphaMask && !q.alphaMask[p] ? -1 : q.pixelToBin[p]);
  const seen = new Uint8Array(w * h);
  const out: { label: number; size: number }[] = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s]) continue;
    const l = label(s);
    const stack = [s];
    seen[s] = 1;
    let size = 0;
    while (stack.length) {
      const p = stack.pop()!;
      size++;
      const x = p % w;
      const visit = (q2: number, ok: boolean) => {
        if (!ok || seen[q2] || label(q2) !== l) return;
        seen[q2] = 1;
        stack.push(q2);
      };
      visit(p - 1, x > 0);
      visit(p + 1, x < w - 1);
      visit(p - w, p >= w);
      visit(p + w, p + w < w * h);
    }
    out.push({ label: l, size });
  }
  return out;
}

function checkInvariants(q: QuantizedImage) {
  expect(q.originalRgba.length).toBe(q.width * q.height * 4);
  expect(q.pixelToBin.length).toBe(q.width * q.height);
  q.bins.forEach((b, i) => expect(b.id).toBe(`bin_${i}`));
  const hist = new Array<number>(q.bins.length).fill(0);
  let opaque = 0;
  for (let p = 0; p < q.width * q.height; p++) {
    if (q.alphaMask && !q.alphaMask[p]) continue;
    hist[q.pixelToBin[p]]++;
    opaque++;
  }
  expect(q.bins.map((b) => b.pixelCount)).toEqual(hist);
  if (opaque > 0) {
    expect(Math.abs(q.bins.reduce((s, b) => s + b.weight, 0) - 1)).toBeLessThan(1e-6);
    q.bins.forEach((b) => expect(b.weight).toBeCloseTo(b.pixelCount / opaque, 12));
  }
  const labs = q.bins.filter((b) => !b.host).map((b) => rgbToLab(b.color));
  for (let i = 0; i < labs.length; i++) {
    for (let j = i + 1; j < labs.length; j++) {
      expect(deltaE2000(labs[i], labs[j])).toBeGreaterThanOrEqual(MERGE_DELTA_E);
    }
  }
}

function looseCells(q: QuantizedImage): number {
  const { width: w, height: h } = q;
  const label = (p: number) => (q.alphaMask && !q.alphaMask[p] ? -1 : q.pixelToBin[p]);
  const solid = new Uint8Array(w * h);
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const p = y * w + x;
      const l = label(p);
      if (label(p + 1) === l && label(p + w) === l && label(p + w + 1) === l) {
        solid[p] = solid[p + 1] = solid[p + w] = solid[p + w + 1] = 1;
      }
    }
  }
  return solid.reduce((n, v) => n + 1 - v, 0);
}

const defaults = { physicalWidth: 80, physicalHeight: 60, pitch: 0.4, minRegionMm2: 1 };

describe('gridSize', () => {
  it('gives two cells per pitch', () => {
    expect(gridSize(80, 60, 0.4)).toEqual({ width: 400, height: 300, cellMm: expect.closeTo(0.2, 9) });
  });

  it('caps the long side and reports the effective pitch', () => {
    const g = gridSize(256, 192, 0.2);
    expect(g.width).toBe(MAX_GRID_CELLS);
    expect(g.height).toBe(768);
    expect(g.cellMm).toBeCloseTo(0.25, 9);
  });

  it('min region threshold is 25 cells at the defaults', () => {
    expect(minRegionCells(1, 0.2)).toBe(25);
    expect(minRegionCells(0.64, 0.4)).toBe(4);
  });

  it('min region never drops below two cells', () => {
    expect(minRegionCells(0, 0.4)).toBe(2);
    expect(minRegionCells(1, 1)).toBe(2);
  });
});

describe('resampleArea', () => {
  it('averages exact pixel footprints and keeps flat colour', () => {
    const src = paint(9, 3, (x) => (x < 3 ? [255, 0, 0] : x < 6 ? [0, 255, 0] : [0, 0, 255]));
    const out = resampleArea(src, 3, 1);
    expect(Array.from(out)).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
  });

  it('weights colour by alpha', () => {
    const src: SourceImage = { rgba: new Uint8ClampedArray([200, 0, 0, 255, 0, 0, 200, 0]), width: 2, height: 1 };
    expect(Array.from(resampleArea(src, 1, 1))).toEqual([200, 0, 0, 128]);
  });
});

describe('prepareGrid', () => {
  it('2000x1500 at 80 mm -> 400x300 grid, fast', () => {
    const src = photo(2000, 1500);
    const small = photo(200, 150);
    const palette = buildPalette(small, 8);
    prepareGrid(small, palette, defaults);
    const t = performance.now();
    const q = prepareGrid(src, palette, defaults);
    const ms = performance.now() - t;
    expect(q.width).toBe(400);
    expect(q.height).toBe(300);
    expect(q.cellMm).toBeCloseTo(0.2, 9);
    if (!process.env.CI) expect(ms).toBeLessThan(400);
    checkInvariants(q);
  });

  it('caps the long side at 1024 cells', () => {
    const src = photo(300, 200);
    const q = prepareGrid(src, buildPalette(src, 6), { ...defaults, physicalWidth: 256, physicalHeight: 170, pitch: 0.3 });
    expect(q.width).toBe(1024);
    expect(q.height).toBe(680);
    expect(q.cellMm).toBeCloseTo(0.25, 9);
    checkInvariants(q);
  });

  it('is deterministic', () => {
    const src = photo(400, 300);
    const a = prepareGrid(src, buildPalette(src, 8), defaults);
    const b = prepareGrid(src, buildPalette(src, 8), defaults);
    expect(Array.from(a.pixelToBin)).toEqual(Array.from(b.pixelToBin));
    expect(a.bins).toEqual(b.bins);
  });

  it('leaves no region under the minimum on a noisy photo', () => {
    const src = photo(1024, 1024, 8);
    const q = prepareGrid(src, buildPalette(src, 12), { ...defaults, physicalHeight: 80 });
    const min = minRegionCells(1, q.cellMm!);
    expect(min).toBe(25);
    expect(Math.min(...regions(q).map((r) => r.size))).toBeGreaterThanOrEqual(min);
    checkInvariants(q);
  });

  it('scales the minimum with the region setting', () => {
    const src = photo(512, 384, 10);
    const palette = buildPalette(src, 12);
    const q = prepareGrid(src, palette, { ...defaults, minRegionMm2: 4 });
    expect(Math.min(...regions(q).map((r) => r.size))).toBeGreaterThanOrEqual(100);
    const finest = prepareGrid(src, palette, { ...defaults, minRegionMm2: 0 });
    const smallest = Math.min(...regions(finest).map((r) => r.size));
    expect(smallest).toBeGreaterThanOrEqual(2);
    expect(smallest).toBeLessThan(25);
  });

  it('merges near-duplicate bins', () => {
    const src = paint(40, 30, (x) => (x < 20 ? [128, 128, 128] : [131, 130, 129]));
    const palette = [bin(0, [128, 128, 128], 600), bin(1, [131, 130, 129], 600), bin(2, [200, 30, 30], 10)];
    const q = prepareGrid(src, palette, { ...defaults, physicalWidth: 16, physicalHeight: 12 });
    expect(q.bins).toHaveLength(1);
    checkInvariants(q);
  });

  it('folds a small region into the closest colour', () => {
    const src = paint(30, 30, (x, y) =>
      x >= 14 && x < 16 && y >= 14 && y < 16 ? [255, 120, 0] : x < 15 ? [220, 30, 30] : [30, 30, 220],
    );
    const palette = [bin(0, [220, 30, 30]), bin(1, [30, 30, 220]), bin(2, [255, 120, 0])];
    const q = prepareGrid(src, palette, { ...defaults, physicalWidth: 12, physicalHeight: 12 });
    expect(q.width).toBe(60);
    expect(q.bins.map((b) => b.hex)).toEqual([palette[0].hex, palette[1].hex]);
    expect(q.pixelToBin[29 * 60 + 31]).toBe(0);
    checkInvariants(q);
  });

  it('dissolves a thin edge blend but keeps a thin dark outline', () => {
    const blend = paint(60, 40, (x) => (x < 30 ? [255, 255, 255] : x === 30 ? [148, 168, 228] : [40, 80, 200]));
    const pal = [bin(0, [255, 255, 255]), bin(1, [40, 80, 200]), bin(2, [148, 168, 228])];
    const opts = { ...defaults, physicalWidth: 24, physicalHeight: 16 };
    expect(prepareGrid(blend, pal, opts).bins).toHaveLength(2);

    const outline = paint(60, 40, (x) => (x < 30 ? [255, 255, 255] : x === 30 ? [30, 30, 30] : [250, 200, 40]));
    const pal2 = [bin(0, [255, 255, 255]), bin(1, [250, 200, 40]), bin(2, [30, 30, 30])];
    const q = prepareGrid(outline, pal2, opts);
    expect(q.bins).toHaveLength(3);
    expect(q.pixelToBin[20 * 120 + 60]).toBe(2);
  });
});

describe('dark gaps', () => {
  const [leaf, sunlit, moss, black, sky] = [[62, 63, 26], [94, 95, 21], [85, 94, 62], [16, 20, 18], [215, 239, 239]];
  const tree = (y: number) => (y < 115 ? sunlit : y < 250 ? leaf : moss);

  it('names the colour around a black gap', () => {
    const src = paint(400, 300, (x, y) =>
      x > 150 && x < 190 && y > 100 && y < 140 ? black : tree(y),
    );
    const q = prepareGrid(src, [bin(0, leaf), bin(1, black), bin(2, sunlit), bin(3, moss)], defaults);
    checkInvariants(q);
    expect(q.bins).toHaveLength(4);
    expect(q.bins[1]).toMatchObject({ hex: '#101412', host: 'bin_2' });
  });

  it('lists the same black twice where part of it stands on something light', () => {
    const src = paint(400, 300, (x, y) =>
      y > 100 && y < 140 && ((x > 80 && x < 120) || (x > 280 && x < 320)) ? black : x > 200 ? sky : tree(y),
    );
    const q = prepareGrid(src, [bin(0, black), bin(1, sky), bin(2, leaf), bin(3, sunlit), bin(4, moss)], defaults);
    checkInvariants(q);
    expect(q.bins.map((b) => [b.hex, b.host])).toEqual([
      ['#101412', undefined],
      ['#101412', 'bin_4'],
      ['#d7efef', undefined],
      ['#3e3f1a', undefined],
      ['#5e5f15', undefined],
      ['#555e3e', undefined],
    ]);
  });
});

describe('strips', () => {
  it('leaves nothing one cell wide on a noisy photo', () => {
    const src = photo(700, 500, 10);
    const q = prepareGrid(src, buildPalette(src, 16), { ...defaults, minRegionMm2: 0 });
    expect(looseCells(q)).toBeLessThan(q.width * q.height * 2e-4);
    checkInvariants(q);
  });

  it('drops a line of half a pitch and keeps one of a full pitch', () => {
    const line = (px: number) =>
      paint(120, 80, (_x, y) => (y >= 40 && y < 40 + px ? [20, 20, 20] : [240, 240, 240]));
    const pal = [bin(0, [240, 240, 240]), bin(1, [20, 20, 20])];
    const opts = { physicalWidth: 12, physicalHeight: 8, pitch: 0.4, minRegionMm2: 0 };
    expect(prepareGrid(line(2), pal, opts).bins).toHaveLength(1);
    const kept = prepareGrid(line(4), pal, opts);
    expect(kept.bins).toHaveLength(2);
    expect(kept.bins[1].pixelCount).toBe(2 * kept.width);
    expect(looseCells(kept)).toBe(0);
  });

  it('gives the blended cells beside a thin stroke to the side they hold more of', () => {
    const cover = (x: number) => Math.max(0, Math.min(x + 1, 45.6) - Math.max(x, 40.3));
    const src = paint(120, 80, (x) => [255 - 35 * cover(x), 255 - 205 * cover(x), 255 - 208 * cover(x)]);
    const pal = [bin(0, [255, 255, 255]), bin(1, [220, 50, 47]), bin(2, [238, 150, 150])];
    const q = prepareGrid(src, pal, { physicalWidth: 12, physicalHeight: 8, pitch: 0.4, minRegionMm2: 0 });
    expect(q.bins.map((b) => b.hex)).toEqual([pal[0].hex, pal[1].hex]);
    expect(q.bins[1].pixelCount).toBe(3 * q.height);
  });

  it('keeps a slanted line one pitch wide in one piece', () => {
    const src = paint(240, 160, (x, y) => (Math.abs(y - 30 - x * 0.4) < 2.4 ? [20, 20, 20] : [240, 240, 240]));
    const pal = [bin(0, [240, 240, 240]), bin(1, [20, 20, 20])];
    const q = prepareGrid(src, pal, { physicalWidth: 24, physicalHeight: 16, pitch: 0.4, minRegionMm2: 0 });
    expect(regions(q).filter((r) => r.label === 1)).toHaveLength(1);
    expect(looseCells(q)).toBe(0);
  });
});

describe('thin strips', () => {
  type Stripes = readonly [readonly number[], readonly number[], readonly number[]];
  const opts = { physicalWidth: 4, physicalHeight: 4, pitch: 0.4, minRegionMm2: 1 };
  const halo: Stripes = [[255, 255, 255], [148, 168, 228], [40, 80, 200]];
  const bands: Record<string, Stripes> = {
    orange: [[220, 40, 40], [240, 140, 30], [245, 220, 40]],
    grey: [[20, 20, 20], [128, 128, 128], [245, 245, 245]],
    purple: [[220, 40, 40], [130, 50, 140], [40, 80, 220]],
  };

  function stripes([l, m, r]: Stripes, mmPerPx: number, x0: number, w: number, antiAlias: boolean): SourceImage {
    const side = Math.round(4 / mmPerPx);
    const leftOf = (edge: number, x: number) => {
      const share = Math.min(1, Math.max(0, edge / mmPerPx - x));
      return antiAlias ? share : Math.round(share);
    };
    return paint(side, side, (x) => {
      const a = leftOf(x0, x);
      const b = leftOf(x0 + w, x);
      return l.map((v, i) => a * v + (b - a) * m[i] + (1 - b) * r[i]);
    });
  }

  function middleCells(q: QuantizedImage, [l, m, r]: Stripes): number {
    const off = ({ color }: PaletteBin, c: readonly number[]) =>
      Math.hypot(color.r * 255 - c[0], color.g * 255 - c[1], color.b * 255 - c[2]);
    const middle = q.bins.map((b) => off(b, m) < Math.min(off(b, l), off(b, r)));
    return q.pixelToBin.reduce((n, b) => (middle[b] ? n + 1 : n), 0);
  }

  it.each([0.08, 0.1, 0.125, 0.2])('keeps a flat 0.8-1 mm band at any phase, %s mm/px', (mmPerPx) => {
    const lost: string[] = [];
    for (const [name, colors] of Object.entries(bands)) {
      for (const w of [0.8, 1]) {
        for (let k = 0; k < 8; k++) {
          const x0 = 1.6 + k * 0.05;
          const soft = stripes(colors, mmPerPx, x0, w, true);
          const hard = stripes(colors, mmPerPx, x0, w, false);
          const palette = buildPalette(soft, 8);
          if (middleCells(prepareGrid(soft, palette, opts), colors) < 10) lost.push(`${name} ${w} phase ${k} soft`);
          if (middleCells(prepareGrid(hard, palette, opts), colors) < 10) lost.push(`${name} ${w} phase ${k} hard`);
        }
      }
    }
    expect(lost).toEqual([]);
  });

  it.each([0.8, 0.4, 0.1])('dissolves a 1 px halo, %s mm/px', (mmPerPx) => {
    const src = stripes(halo, mmPerPx, 1.6, mmPerPx, false);
    const palette = buildPalette(src, 8);
    for (const minRegionMm2 of [1, 0]) {
      const q = prepareGrid(src, palette, { ...opts, minRegionMm2 });
      expect(middleCells(q, halo)).toBe(0);
      expect(q.bins).toHaveLength(2);
    }
  });

  it('dissolves a soft edge two cells wide', () => {
    const [white, , blue] = halo;
    const src = paint(50, 50, (x) => {
      const t = Math.min(1, Math.max(0, (x - 16) / 18));
      return white.map((v, i) => v + t * (blue[i] - v));
    });
    const q = prepareGrid(src, halo.map((c, i) => bin(i, c)), opts);
    expect(middleCells(q, halo)).toBe(0);
  });
});

describe('prepareGrid alpha', () => {
  const disc = paint(400, 400, (x, y) => (Math.hypot(x + 0.5 - 200, y + 0.5 - 200) < 120 ? [200, 30, 120] : null));

  it('masks the transparent background', () => {
    const q = prepareGrid(disc, buildPalette(disc, 8), { ...defaults, physicalWidth: 40, physicalHeight: 40 });
    expect(q.width).toBe(200);
    let wrong = 0;
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        const r = Math.hypot(x * 2 + 1 - 200, y * 2 + 1 - 200);
        if (r > 122 && q.alphaMask![y * 200 + x] !== 0) wrong++;
        if (r < 118 && q.alphaMask![y * 200 + x] !== 1) wrong++;
      }
    }
    expect(wrong).toBe(0);
    checkInvariants(q);
  });

  it('masked cells add nothing to the weights', () => {
    const q = prepareGrid(disc, buildPalette(disc, 8), { ...defaults, physicalWidth: 40, physicalHeight: 40 });
    const opaque = q.alphaMask!.reduce((s, v) => s + v, 0);
    expect(opaque).toBeLessThan(q.width * q.height * 0.4);
    expect(q.bins).toHaveLength(1);
    expect(q.bins[0].pixelCount).toBe(opaque);
    expect(q.bins[0].weight).toBe(1);
    expect(deltaE2000(rgbToLab(q.bins[0].color), rgbToLab({ r: 200 / 255, g: 30 / 255, b: 120 / 255 }))).toBeLessThan(1);
  });

  it('fills pinholes and drops floating specks', () => {
    const holed = paint(50, 50, (x, y) => (x === 25 && y === 25 ? null : [30, 160, 90]));
    const q = prepareGrid(holed, buildPalette(holed, 4), { ...defaults, physicalWidth: 20, physicalHeight: 20 });
    expect(q.alphaMask!.every((v) => v === 1)).toBe(true);

    const speck = paint(50, 50, (x, y) => (x === 25 && y === 25 ? [30, 160, 90] : null));
    const s = prepareGrid(speck, [bin(0, [30, 160, 90])], { ...defaults, physicalWidth: 20, physicalHeight: 20 });
    expect(s.alphaMask!.every((v) => v === 0)).toBe(true);
    expect(s.bins).toHaveLength(0);
  });

  it('a fully transparent image has no bins', () => {
    const empty: SourceImage = { rgba: new Uint8ClampedArray(20 * 20 * 4), width: 20, height: 20 };
    const q = prepareGrid(empty, buildPalette(empty, 8), defaults);
    expect(q.bins).toHaveLength(0);
    expect(q.alphaMask!.every((v) => v === 0)).toBe(true);
  });
});

describe('buildPalette', () => {
  it('ignores transparent pixels whatever their colour', () => {
    const src = paint(40, 20, (x) => (x < 20 ? [220, 30, 30] : null));
    for (let y = 0; y < 20; y++) for (let x = 20; x < 40; x++) src.rgba.set([0, 255, 0, 0], (y * 40 + x) * 4);
    const pal = buildPalette(src, 4);
    expect(pal).toHaveLength(1);
    expect(pal[0].hex).toBe('#dc1e1e');
  });

  it('returns at most paletteSize bins, heaviest first', () => {
    const src = photo(300, 200, 6);
    for (const k of [2, 8, 24]) {
      const pal = buildPalette(src, k);
      expect(pal.length).toBeLessThanOrEqual(k);
      expect(pal.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < pal.length; i++) expect(pal[i].pixelCount).toBeLessThanOrEqual(pal[i - 1].pixelCount);
    }
  });
});
