import { describe, expect, it } from 'vitest';
import type { BatchSolveResult, QuantizedImage } from '../contract';
import { gridIsFor, stillWorking, type PipelineState } from '../pending';
import { buildPalette, prepareGrid } from '../prepare';
import { testPicture } from '../../../test/picture';

const grid = { width: 200, height: 150, cellMm: 0.4 };
const batch = { recipes: [] } as unknown as BatchSolveResult;

const settled: PipelineState = {
  imageStatus: 'idle',
  quantized: grid as unknown as QuantizedImage,
  batch,
  batchSolving: false,
  batchFailed: false,
  physicalWidth: 80,
  physicalHeight: 60,
  amsSlots: ['a', null, null, null],
};

describe('gridIsFor', () => {
  it('knows the size a grid was made for', () => {
    expect(gridIsFor(grid, 80, 60)).toBe(true);
    expect(gridIsFor(grid, 160, 120)).toBe(false);
    expect(gridIsFor(grid, 40, 30)).toBe(false);
    expect(gridIsFor(grid, 80, 61)).toBe(false);
    expect(gridIsFor({ width: 200, height: 150 }, 160, 120)).toBe(true);
  });

  it('agrees with the grids prepareGrid makes', () => {
    const img = testPicture();
    const palette = buildPalette(img, 8);
    for (const [w, h] of [[40, 26.7], [33.3, 22.2]]) {
      const q = prepareGrid(img, palette, { physicalWidth: w, physicalHeight: h, pitch: 0.4, minRegionMm2: 1 });
      expect(gridIsFor(q, w, h)).toBe(true);
      expect(gridIsFor(q, w * 2, h * 2)).toBe(false);
    }
  });
});

describe('stillWorking', () => {
  it('is done when grid and recipes belong to the settings', () => {
    expect(stillWorking(settled)).toBe(false);
  });

  it('waits for the picture, the grid and the recipes', () => {
    expect(stillWorking({ ...settled, imageStatus: 'decoding' })).toBe(true);
    expect(stillWorking({ ...settled, imageStatus: 'preparing' })).toBe(true);
    expect(stillWorking({ ...settled, batchSolving: true })).toBe(true);
    expect(stillWorking({ ...settled, batch: null })).toBe(true);
  });

  it('waits when the size changed and the new grid has not started yet', () => {
    expect(stillWorking({ ...settled, physicalWidth: 160, physicalHeight: 120 })).toBe(true);
  });

  it('gives up on what will never come', () => {
    expect(stillWorking({ ...settled, imageStatus: 'error', physicalWidth: 160 })).toBe(false);
    expect(stillWorking({ ...settled, quantized: null })).toBe(false);
    expect(stillWorking({ ...settled, batch: null, batchFailed: true })).toBe(false);
    expect(stillWorking({ ...settled, batch: null, amsSlots: [null, null, null, null] })).toBe(false);
  });
});
