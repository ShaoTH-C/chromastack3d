import { describe, expect, it } from 'vitest';
import { borderColors, removeBackground } from '../background';
import type { SourceImage } from '../contract';

const WHITE = [255, 255, 255, 255];
const RED = [255, 0, 0, 255];
const BLACK = [0, 0, 0, 255];
const YELLOW = [255, 255, 0, 255];

function paint(width: number, height: number, at: (x: number, y: number) => number[]): SourceImage {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rgba.set(at(x, y), (y * width + x) * 4);
  }
  return { rgba, width, height, name: 'logo.jpg' };
}

const inside = (x: number, y: number, lo: number, hi: number) => x >= lo && x <= hi && y >= lo && y <= hi;
const pixel = (img: SourceImage, x: number, y: number) => [...img.rgba.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

describe('removeBackground', () => {
  it('cuts what reaches the border and keeps the same colour inside the subject', () => {
    const img = paint(20, 20, (x, y) => (inside(x, y, 9, 10) ? WHITE : inside(x, y, 6, 13) ? RED : WHITE));
    const out = removeBackground(img, 10);
    expect(out).not.toBe(img);
    expect(out.name).toBe('logo.jpg');
    expect(pixel(out, 0, 0)[3]).toBe(0);
    expect(pixel(out, 5, 10)[3]).toBe(0);
    expect(pixel(out, 9, 9)).toEqual(WHITE);
    expect(pixel(out, 6, 6)).toEqual(RED);
    expect(pixel(out, 13, 9)).toEqual(RED);
    expect(pixel(img, 0, 0)[3]).toBe(255);
  });

  it('follows noise inside the tolerance and stops at it', () => {
    const img = paint(16, 16, (x, y) => {
      if (inside(x, y, 5, 10)) return [200, 200, 200, 255];
      const v = 250 - ((x * 7 + y * 3) % 5);
      return [v, v, v, 255];
    });
    const loose = removeBackground(img, 30);
    expect(pixel(loose, 8, 8)[3]).toBe(0);
    const tight = removeBackground(img, 8);
    expect(pixel(tight, 1, 1)[3]).toBe(0);
    expect(pixel(tight, 8, 8)[3]).toBe(255);
  });

  it('turns a blended edge half transparent and takes the background out of its colour', () => {
    const pink = [255, 128, 128, 255];
    const img = paint(18, 8, (x, y) => {
      if (y < 2 || y > 5 || x < 5 || x > 12) return WHITE;
      return x === 5 || x === 12 ? pink : RED;
    });
    const out = removeBackground(img, 10);
    for (const x of [5, 12]) {
      const [r, g, b, a] = pixel(out, x, 3);
      expect(a).toBeGreaterThan(118);
      expect(a).toBeLessThan(138);
      expect(r).toBe(255);
      expect(Math.max(g, b)).toBeLessThan(6);
    }
    expect(pixel(out, 6, 3)).toEqual(RED);
    expect(pixel(out, 4, 3)[3]).toBe(0);
  });

  it('keeps a thin rim that has a colour of its own', () => {
    const img = paint(12, 12, (x, y) => (inside(x, y, 4, 7) ? BLACK : inside(x, y, 3, 8) ? YELLOW : WHITE));
    const out = removeBackground(img, 10);
    expect(pixel(out, 3, 3)).toEqual(YELLOW);
    expect(pixel(out, 3, 6)).toEqual(YELLOW);
    expect(pixel(out, 8, 8)).toEqual(YELLOW);
    expect(pixel(out, 2, 6)[3]).toBe(0);
  });

  it('leaves a subject alone that only touches the border', () => {
    const img = paint(20, 20, (x, y) => (y >= 12 && x >= 8 && x <= 11 ? RED : WHITE));
    expect(borderColors(img)).toHaveLength(1);
    const out = removeBackground(img, 10);
    expect(pixel(out, 9, 19)).toEqual(RED);
    expect(pixel(out, 0, 19)[3]).toBe(0);
  });

  it('takes two border colours for a background in two halves', () => {
    const blue = [40, 80, 200, 255];
    const img = paint(20, 20, (x, y) => (inside(x, y, 8, 11) ? RED : y < 10 ? blue : WHITE));
    expect(borderColors(img)).toHaveLength(2);
    const out = removeBackground(img, 10);
    expect(pixel(out, 2, 2)[3]).toBe(0);
    expect(pixel(out, 2, 17)[3]).toBe(0);
    expect(pixel(out, 9, 9)).toEqual(RED);
  });

  it('goes through parts that are empty already', () => {
    const img = paint(12, 12, (x, y) => (inside(x, y, 5, 6) ? RED : inside(x, y, 3, 8) ? WHITE : [0, 0, 0, 0]));
    expect(removeBackground(img, 10)).toBe(img);
    const half = paint(12, 12, (x, y) => (inside(x, y, 5, 6) ? RED : x < 3 ? [0, 0, 0, 0] : WHITE));
    const out = removeBackground(half, 10);
    expect(pixel(out, 4, 5)[3]).toBe(0);
    expect(pixel(out, 5, 5)).toEqual(RED);
  });
});
