import { describe, expect, it } from 'vitest';
import { rgbToHex } from '../../color/conversion';
import type { PaletteBin, QuantizedImage, SourceImage } from '../contract';
import { flipShift, ringArea2, shapesOf, traceOutlines, type Shapes } from '../outlines';
import { prepareGrid } from '../prepare';

const W = 600;
const H = 450;
const MM = 80 / W;
const CELL = 0.2;
const SKY = [158, 216, 242];
const SUN = [239, 194, 80];

function draw(inside: (x: number, y: number) => boolean): SourceImage {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let n = 0;
      for (let k = 0; k < 16; k++) if (inside(x + ((k & 3) + 0.5) / 4, y + ((k >> 2) + 0.5) / 4)) n++;
      const t = n / 16;
      rgba.set([SKY[0] + t * (SUN[0] - SKY[0]), SKY[1] + t * (SUN[1] - SKY[1]), SKY[2] + t * (SUN[2] - SKY[2]), 255], (y * W + x) * 4);
    }
  }
  return { rgba, width: W, height: H };
}

const bins: PaletteBin[] = [SKY, SUN].map((c, i) => {
  const color = { r: c[0] / 255, g: c[1] / 255, b: c[2] / 255 };
  return { id: `bin_${i}`, color, hex: rgbToHex(color), weight: 0.5, pixelCount: 1000 };
});

const grid = (inside: (x: number, y: number) => boolean): QuantizedImage =>
  prepareGrid(draw(inside), bins, { physicalWidth: 80, physicalHeight: 60, pitch: 0.4, minRegionMm2: 1 });

function worst(s: Shapes, off: (xMm: number, yMm: number) => number): number {
  let max = 0;
  for (let r = 0; r + 1 < s.ringStart.length; r++) {
    for (let i = s.ringStart[r], j = s.ringStart[r + 1] - 1; i < s.ringStart[r + 1]; j = i++) {
      const x = s.points[i * 2] * CELL, y = s.points[i * 2 + 1] * CELL;
      const px = s.points[j * 2] * CELL, py = s.points[j * 2 + 1] * CELL;
      max = Math.max(max, Math.abs(off(x, y)), Math.abs(off((x + px) / 2, (y + py) / 2)));
    }
  }
  return max;
}

describe('outlines placed by the blend in the edge cells', () => {
  const cx = 301.3 * MM;
  const cy = 199.6 * MM;
  const disc = grid((x, y) => Math.hypot(x * MM - cx, y * MM - cy) < 5.8);
  const round = (x: number, y: number) => Math.hypot(x - cx, y - cy) - 5.8;

  it('draws a 5.8 mm circle within 0.03 mm', () => {
    const o = traceOutlines(disc.width, disc.height, disc.pixelToBin, disc.alphaMask, disc.edgeShift);
    const s = shapesOf(o, [0, 1]);
    expect(worst(s, round)).toBeLessThan(0.03);
    expect(s.points.length / 2).toBeLessThan(100);
    const plain = shapesOf(traceOutlines(disc.width, disc.height, disc.pixelToBin, disc.alphaMask), [0, 1]);
    expect(worst(plain, round)).toBeGreaterThan(0.06);
  });

  it('draws the same circle on rows turned upside down', () => {
    const { width: w, height: h } = disc;
    const labels = new Int32Array(w * h);
    for (let y = 0; y < h; y++) labels.set(disc.pixelToBin.subarray(y * w, y * w + w), (h - 1 - y) * w);
    const s = shapesOf(traceOutlines(w, h, labels, null, flipShift(disc.edgeShift!, w, h)), [0, 1]);
    expect(worst(s, (x, y) => round(x, 60 - y))).toBeLessThan(0.03);
  });

  it('keeps a 30 degree edge within 0.02 mm, away from the frame', () => {
    const k = Math.tan(Math.PI / 6);
    const q = grid((x, y) => y > 60.4 + k * x);
    const o = traceOutlines(q.width, q.height, q.pixelToBin, q.alphaMask, q.edgeShift);
    const a = o.left.findIndex((l, i) => l >= 0 && o.right[i] >= 0);
    const pts = Array.from(o.points.subarray(o.arcStart[a] * 2, o.arcStart[a + 1] * 2));
    expect(pts.length / 2).toBeLessThan(12);
    for (let x = 5; x < q.width - 5; x += 13) {
      let p = 0;
      while (pts[p + 2] < x) p += 2;
      const y = pts[p + 1] + ((x - pts[p]) / (pts[p + 2] - pts[p])) * (pts[p + 3] - pts[p + 1]);
      expect(Math.abs(y * CELL - (60.4 * MM + k * x * CELL)) * Math.cos(Math.PI / 6)).toBeLessThan(0.02);
    }
  });

  it('puts the corners of a rectangle where they are drawn, between the cell borders', () => {
    const q = grid((x, y) => x > 100.25 && x < 220.75 && y > 80.5 && y < 170.25);
    const s = shapesOf(traceOutlines(q.width, q.height, q.pixelToBin, q.alphaMask, q.edgeShift), [0, 1]);
    const corners = Array.from({ length: s.points.length / 2 }, (_, i) => [s.points[i * 2], s.points[i * 2 + 1]]);
    expect(corners).toHaveLength(4);
    const cells = (px: number) => (px * MM) / CELL;
    for (const [x, y] of corners) {
      expect(Math.min(Math.abs(x - cells(100.25)), Math.abs(x - cells(220.75)))).toBeLessThan(0.05);
      expect(Math.min(Math.abs(y - cells(80.5)), Math.abs(y - cells(170.25)))).toBeLessThan(0.05);
    }
    expect(-ringArea2(s, 0) / 2).toBeCloseTo((cells(220.75) - cells(100.25)) * (cells(170.25) - cells(80.5)), -1);
  });

  it('still splits the picture without gap or overlap', () => {
    const o = traceOutlines(disc.width, disc.height, disc.pixelToBin, disc.alphaMask, disc.edgeShift);
    let total = 0;
    for (const inside of [[1, 0], [0, 1]]) {
      const s = shapesOf(o, inside);
      for (let r = 0; r + 1 < s.ringStart.length; r++) total -= ringArea2(s, r) / 2;
    }
    expect(total).toBe(disc.width * disc.height);
  });
});
