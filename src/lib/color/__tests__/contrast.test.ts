import { describe, expect, it } from 'vitest';
import { contrast, inkOn, luminance } from '../contrast';
import { hexToRgb } from '../conversion';
import { BAMBU_COLORS } from '../../filaments/bambuColors';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';

describe('contrast', () => {
  it('matches the WCAG reference pairs', () => {
    expect(contrast(hexToRgb('#000000'), hexToRgb('#ffffff'))).toBeCloseTo(21, 6);
    expect(contrast(hexToRgb('#767676'), hexToRgb('#ffffff'))).toBeCloseTo(4.54, 2);
    expect(luminance(hexToRgb('#ffffff'))).toBeCloseTo(1, 9);
  });

  it('picks black on mid tones a gamma luma would call dark', () => {
    expect(inkOn('#00ae42')).toBe('#000000');
    expect(inkOn('#0086d6')).toBe('#000000');
    expect(inkOn('#ec008c')).toBe('#000000');
    expect(inkOn('#c12e1f')).toBe('#ffffff');
    expect(inkOn('#0a2989')).toBe('#ffffff');
  });

  it('keeps 4.5 : 1 on every library spool and every boxed Bambu color', () => {
    const hexes = [
      ...DEFAULT_FILAMENTS.map((f) => f.hex),
      ...Object.values(BAMBU_COLORS).flatMap((line) => line.map(([, hex]) => hex)),
    ];
    for (const hex of hexes) {
      expect(contrast(hexToRgb(hex), hexToRgb(inkOn(hex)))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('never drops under 4.5 : 1 on any gray', () => {
    for (let v = 0; v < 256; v++) {
      const hex = `#${v.toString(16).padStart(2, '0').repeat(3)}`;
      expect(contrast(hexToRgb(hex), hexToRgb(inkOn(hex)))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
