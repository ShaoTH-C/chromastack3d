import { describe, it, expect } from 'vitest';
import { rgbToLab } from '../../color/conversion';
import { deltaE2000 } from '../../color/deltaE';
import { filamentKM, solidColor } from '../../color/km';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import {
  MAX_CYCLE,
  MAX_RUN,
  arrangeCycles,
  countToolChanges,
  longestRun,
  pickWallMix,
  wallCandidates,
  wallColor,
} from '../wallMix';

const km = (id: string) => filamentKM(DEFAULT_FILAMENTS.find((f) => f.id === id)!);
const KMS = ['bambu-white', 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'].map(km);
const BACKING = solidColor(KMS[0]);
const CANDIDATES = wallCandidates(KMS, BACKING);

describe('wall mix', () => {
  it('cyan and yellow layers read as green', () => {
    const lab = rgbToLab(wallColor(KMS, [0, 1, 0, 1], BACKING));
    expect(lab.a).toBeLessThan(-15);
    expect(lab.b).toBeGreaterThan(10);
  });

  it("a filament's own wall colour picks that filament alone", () => {
    for (let f = 0; f < 4; f++) {
      const counts = [0, 0, 0, 0];
      counts[f] = 1;
      const mix = pickWallMix(wallColor(KMS, counts, BACKING), CANDIDATES);
      expect(mix.counts).toEqual(counts);
      expect(mix.deltaE).toBeLessThan(1e-6);
    }
  });

  it('a mixed target gets closer with a mix than with any single filament', () => {
    const target = wallColor(KMS, [0, 2, 0, 1], BACKING);
    const mix = pickWallMix(target, CANDIDATES);
    expect(mix.counts.filter((c) => c > 0).length).toBeGreaterThan(1);
    const single = Math.min(
      ...[0, 1, 2, 3].map((f) => deltaE2000(rgbToLab(target), rgbToLab(wallColor(KMS, [0, 1, 2, 3].map((i) => (i === f ? 1 : 0)), BACKING)))),
    );
    expect(mix.deltaE).toBeLessThan(single);
  });

  it('cycles stay within 6 layers and can be laid out without long runs', () => {
    expect(CANDIDATES.length).toBeGreaterThan(50);
    for (const c of CANDIDATES) {
      const total = c.counts.reduce((a, b) => a + b, 0);
      expect(total).toBeLessThanOrEqual(MAX_CYCLE);
      const [cycle] = arrangeCycles([{ counts: c.counts, weight: 1 }]);
      expect(cycle).toHaveLength(total);
      c.counts.forEach((n, f) => expect(cycle.filter((x) => x === f)).toHaveLength(n));
      if (c.counts.filter((n) => n > 0).length > 1) expect(longestRun(cycle)).toBeLessThanOrEqual(MAX_RUN);
    }
  });

  it('puts the shared filament of two mixes in the same layers', () => {
    const cycles = arrangeCycles([
      { counts: [0, 1, 0, 1], weight: 0.6 },
      { counts: [0, 0, 1, 1], weight: 0.4 },
    ]);
    expect(cycles[0].indexOf(3)).toBe(cycles[1].indexOf(3));
  });

  it('counts filament swaps over the layers', () => {
    expect(countToolChanges([1, 1, 1])).toBe(0);
    expect(countToolChanges([1, 2, 1, 2])).toBe(3);
    expect(countToolChanges([3, 3])).toBe(2);
    expect(countToolChanges([1, 3, 2])).toBe(1);
    expect(countToolChanges([1, 0, 0, 1])).toBe(0);
    expect(countToolChanges([])).toBe(0);
  });
});
