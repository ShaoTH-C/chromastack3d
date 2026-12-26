import { describe, expect, it } from 'vitest';
import { ticks, tickStep } from '../ticks';

describe('tickStep', () => {
  it('is round and never crowds the ruler', () => {
    expect([0.6, 1.9, 30, 53, 80, 100, 101, 150, 250].map(tickStep)).toEqual([0.2, 0.5, 10, 20, 20, 20, 50, 50, 50]);
    for (let mm = 0.3; mm < 400; mm *= 1.07) {
      const n = ticks(mm, tickStep(mm)).length;
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(6);
    }
  });
});

describe('ticks', () => {
  it('starts at 0 and stays on the ruler', () => {
    expect(ticks(53.3, 20)).toEqual([0, 20, 40]);
    expect(ticks(80, 20)).toEqual([0, 20, 40, 60, 80]);
    expect(ticks(0.6, 0.2)).toEqual([0, 0.2, 0.4, 0.6]);
  });
});
