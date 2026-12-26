import { describe, expect, it } from 'vitest';
import { firstLayer, flatStep, layerSteps, lineWidth, meshStep, nearest, NOZZLES } from '../slicer';

describe('nozzles', () => {
  it.each(NOZZLES)('%s mm: every step is one the printer takes', (n) => {
    const steps = layerSteps(n);
    expect(steps).toHaveLength(4);
    for (const h of steps) {
      expect(h).toBeGreaterThanOrEqual(0.2 * n - 1e-9);
      expect(h).toBeLessThanOrEqual(0.7 * n + 1e-9);
    }
    expect(steps).toContain(flatStep(n));
    expect(steps).toContain(meshStep(n));
    expect(firstLayer(n)).toBeLessThan(lineWidth(n));
  });

  it('0.4 stays as it was', () => {
    expect([firstLayer(), flatStep(), meshStep()]).toEqual([0.2, 0.08, 0.12]);
    expect(lineWidth()).toBeCloseTo(0.42);
  });

  it('nearest takes the thinner of two equally close ones', () => {
    expect(nearest([0.12, 0.18, 0.24, 0.3], 0.2)).toBe(0.18);
    expect(nearest([1, 2, 3], 1.5)).toBe(1);
    expect(nearest([1, 2, 3], 9)).toBe(3);
  });
});
