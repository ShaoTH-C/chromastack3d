import { describe, expect, it } from 'vitest';
import { flatRanges, MAX_FLAT_RANGES } from '../flatRanges';

const STEP = 0.12;

describe('flatRanges', () => {
  it('merges neighbouring layers into one range', () => {
    expect(flatRanges([], 3 * STEP)).toEqual([]);
    expect(flatRanges([0, 5, 10], 3 * STEP)).toEqual([0, 0, 5, 5, 10, 10]);
    const tilted = Array.from({ length: 20 }, (_, i) => 30 + i * STEP);
    const out = flatRanges([0, ...tilted], 3 * STEP);
    expect(out).toHaveLength(4);
    expect(out.slice(0, 3)).toEqual([0, 0, 30]);
    expect(out[3]).toBeCloseTo(30 + 19 * STEP);
  });

  it('keeps heights apart that are farther than the reach', () => {
    expect(flatRanges([0, 0.5], 3 * STEP)).toEqual([0, 0, 0.5, 0.5]);
    expect(flatRanges([0, 0.3], 3 * STEP)).toEqual([0, 0.3]);
  });

  it('sorts first and leaves the input alone', () => {
    const z = [10, 0, 10.12];
    expect(flatRanges(z, 3 * STEP)).toEqual([0, 0, 10, 10.12]);
    expect(z).toEqual([10, 0, 10.12]);
  });

  it('keeps the highest when there are too many', () => {
    const steps = Array.from({ length: 40 }, (_, i) => i);
    const out = flatRanges(steps, 3 * STEP);
    expect(out).toHaveLength(2 * MAX_FLAT_RANGES);
    expect(out[0]).toBe(24);
    expect(out[out.length - 1]).toBe(39);
    expect(flatRanges(steps, 3 * STEP, 2)).toEqual([38, 38, 39, 39]);
  });
});
