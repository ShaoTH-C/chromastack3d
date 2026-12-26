import { describe, expect, it } from 'vitest';
import { hexToRgb } from '../../color/conversion';
import { colorRows, putSwap, withSwaps } from '../colorSwaps';
import type { QuantizedImage } from '../contract';

const grid = (...hexes: string[]): QuantizedImage => ({
  width: hexes.length,
  height: 1,
  bins: hexes.map((hex, i) => ({ id: `bin_${i}`, hex, color: hexToRgb(hex), weight: 1 / hexes.length, pixelCount: 1 })),
  pixelToBin: Uint16Array.from(hexes.keys()),
  originalRgba: new Uint8ClampedArray(hexes.length * 4),
});
const hexes = (q: QuantizedImage) => q.bins.map((b) => b.hex);

describe('withSwaps', () => {
  const q = grid('#9fd5f2', '#f7f7f7');

  it('replaces one colour and remembers the own one', () => {
    const swapped = withSwaps(q, { '#9fd5f2': '#2040a0' });
    expect(hexes(swapped)).toEqual(['#2040a0', '#f7f7f7']);
    expect(swapped.bins[0]).toMatchObject({ id: 'bin_0', weight: 0.5, color: hexToRgb('#2040a0'), own: { hex: '#9fd5f2' } });
    expect(swapped.pixelToBin).toBe(q.pixelToBin);
  });

  it('gives back the very colours when the swap goes', () => {
    const exact = { ...q, bins: q.bins.map((b) => ({ ...b, color: { ...b.color, r: b.color.r + 1e-4 } })) };
    expect(withSwaps(withSwaps(exact, { '#9fd5f2': '#2040a0' }), {})).toEqual(exact);
  });

  it('is the same grid when there is nothing to swap', () => {
    expect(withSwaps(q, {})).toBe(q);
    expect(withSwaps(q, { '#ff0000': '#00ff00' })).toBe(q);
  });

  it('follows a colour that another size moved a little', () => {
    expect(hexes(withSwaps(grid('#a1d5f1', '#f7f7f7'), { '#9fd5f2': '#2040a0' }))).toEqual(['#2040a0', '#f7f7f7']);
    expect(hexes(withSwaps(grid('#b8dff0', '#f7f7f7'), { '#9fd5f2': '#2040a0' }))).toEqual(['#b8dff0', '#f7f7f7']);
  });
});

describe('colorRows', () => {
  const q = grid('#101412', '#101412', '#f7f7f7');
  q.bins[1].weight = 0.6;

  it('puts both prints of a black in one row, the larger one first', () => {
    expect(colorRows(q.bins).map((row) => row.map((b) => b.id))).toEqual([['bin_1', 'bin_0'], ['bin_2']]);
  });

  it('keeps two colours apart that were swapped for the same one', () => {
    const swapped = withSwaps(q, { '#101412': '#ff0000', '#f7f7f7': '#ff0000' });
    expect(colorRows(swapped.bins)).toHaveLength(2);
  });
});

describe('putSwap', () => {
  it('keeps one swap for a colour, also after it moved', () => {
    expect(putSwap({ '#9fd5f2': '#2040a0' }, '#a1d5f1', '#ff0000')).toEqual({ '#a1d5f1': '#ff0000' });
    expect(putSwap({ '#9fd5f2': '#2040a0' }, '#f7f7f7', '#ffffff')).toEqual({ '#9fd5f2': '#2040a0', '#f7f7f7': '#ffffff' });
  });

  it('drops the swap for null and for the own colour', () => {
    expect(putSwap({ '#9fd5f2': '#2040a0' }, '#9fd5f2', null)).toEqual({});
    expect(putSwap({ '#9fd5f2': '#2040a0' }, '#9fd5f2', '#9fd5f2')).toEqual({});
  });
});
