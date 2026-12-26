import { describe, expect, it } from 'vitest';
import { DEFAULT_AMS_PRESET, DEFAULT_BASE, DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { buildBatchRequest, type BatchSolveInputs } from '../../optimizer/batchRequest';
import { solveBatch } from '../../optimizer/solveBatch';
import { rgbToLab } from '../../color/conversion';
import { DEFAULT_BASE_THICKNESS, DEFAULT_SETTINGS } from '../../../store/defaults';
import { printableLightness } from '../spoolRange';

const inputs: BatchSolveInputs = {
  filaments: DEFAULT_FILAMENTS,
  amsSlots: DEFAULT_AMS_PRESET,
  baseFilamentId: DEFAULT_BASE,
  baseThickness: DEFAULT_BASE_THICKNESS,
  settings: DEFAULT_SETTINGS,
};

describe('printableLightness', () => {
  it.each([
    ['front-lit', {}],
    ['front-lit with relief', { reliefMm: 0.8 }],
    ['back-lit', { viewingMode: 'transmissive' as const, printFlipped: true }],
    ['back-lit with relief', { viewingMode: 'transmissive' as const, printFlipped: true, reliefMm: 2 }],
  ])('matches what the solver prints for navy and white, %s', (_, look) => {
    const these = { ...inputs, settings: { ...DEFAULT_SETTINGS, ...look } };
    const span = printableLightness(these)!;
    const bins = [
      { id: 'dark', target: { r: 0, g: 0.03, b: 0.2 }, weight: 1 },
      { id: 'light', target: { r: 1, g: 1, b: 1 }, weight: 1 },
    ];
    const [dark, light] = solveBatch(buildBatchRequest(these, bins)).recipes.map((r) => rgbToLab(r.predicted).l);
    expect(span.lo).toBeLessThanOrEqual(dark + 0.01);
    expect(span.lo).toBeGreaterThan(dark - 6);
    expect(span.hi).toBeGreaterThanOrEqual(light - 0.01);
    expect(span.hi).toBeLessThan(light + 3);
  });

  it('reaches further down with black loaded', () => {
    const withBlack = { ...inputs, amsSlots: ['bambu-black', 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'] };
    expect(printableLightness(withBlack)!.lo).toBeLessThan(printableLightness(inputs)!.lo - 10);
  });

  it('goes darker with extra thickness under a backlit print', () => {
    const backlit = { ...DEFAULT_SETTINGS, viewingMode: 'transmissive' as const, printFlipped: true };
    const thin = printableLightness({ ...inputs, settings: { ...backlit, reliefMm: 0 } })!;
    const thick = printableLightness({ ...inputs, settings: { ...backlit, reliefMm: 2 } })!;
    expect(thick.lo).toBeLessThan(thin.lo);
    expect(thick.hi).toBeCloseTo(thin.hi, 6);
  });

  it('is null with nothing loaded', () => {
    expect(printableLightness({ ...inputs, amsSlots: [null, null, null, null] })).toBeNull();
  });
});
