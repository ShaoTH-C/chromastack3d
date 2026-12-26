import { describe, expect, it } from 'vitest';
import { solveRecipe } from '../solveRecipe';
import { solveBatch } from '../solveBatch';
import { buildBatchRequest } from '../batchRequest';
import type { PrintSettings } from '../../color/mixing';
import { hexToRgb, rgbToLab } from '../../color/conversion';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';

const settings = (base: string, model: PrintSettings['model'] = 'kubelkaMunk'): PrintSettings => ({
  base: hexToRgb(base),
  layerStep: 0.08,
  colorLayers: 4,
  model,
});
const white = DEFAULT_FILAMENTS.find((f) => f.id === 'bambu-white')!;
const yellow = DEFAULT_FILAMENTS.find((f) => f.id === 'bambu-yellow')!;

describe('what the print lies on', () => {
  it.each(['kubelkaMunk', 'beerLambert'] as const)('a dark backing darkens a thin print (%s)', (model) => {
    const on = (base: string) =>
      solveRecipe({
        target: hexToRgb('#f2d933'),
        colors: [yellow],
        base: null,
        baseThickness: 0,
        settings: settings(base, model),
      });
    expect(rgbToLab(on('#000000').predicted).l).toBeLessThan(rgbToLab(on('#ffffff').predicted).l - 2);
  });

  it('reaches the image solver too', () => {
    const on = (base: string) =>
      solveBatch(
        buildBatchRequest(
          {
            filaments: DEFAULT_FILAMENTS,
            amsSlots: [white.id, null, null, null],
            baseFilamentId: white.id,
            baseThickness: 0.44,
            settings: settings(base),
          },
          [{ id: 'bin_0', target: { r: 1, g: 1, b: 1 }, weight: 1 }],
        ),
      ).recipes[0];
    expect(rgbToLab(on('#000000').predicted).l).toBeLessThan(rgbToLab(on('#ffffff').predicted).l - 2);
  });
});
