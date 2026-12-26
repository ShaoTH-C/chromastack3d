import { describe, it, expect } from 'vitest';
import { deltaE2000 } from '../deltaE';
import type { LAB } from '../conversion';

const lab = (l: number, a: number, b: number): LAB => ({ l, a, b });

// from Table 1 of Sharma, Wu and Dalal (2005)
const SHARMA_PAIRS: Array<{ a: LAB; b: LAB; expected: number; note: string }> = [
  { a: lab(50, 2.6772, -79.7751), b: lab(50, 0, -82.7485), expected: 2.0425, note: 'row 1' },
  { a: lab(50, 3.1571, -77.2803), b: lab(50, 0, -82.7485), expected: 2.8615, note: 'row 2' },
  { a: lab(50, -1.3802, -84.2814), b: lab(50, 0, -82.7485), expected: 1.0000, note: 'row 4' },
  { a: lab(50, 2.5, 0), b: lab(50, 0, -2.5), expected: 4.3065, note: 'row 9' },
  { a: lab(60.2574, -34.0099, 36.2677), b: lab(60.4626, -34.1751, 39.4387), expected: 1.2644, note: 'row 14' },
  { a: lab(2.0776, 0.0795, -1.135), b: lab(0.9033, -0.0636, -0.5514), expected: 0.9082, note: 'row 27' },
];

describe('deltaE2000: Sharma 2005 reference pairs', () => {
  it.each(SHARMA_PAIRS)(
    'matches reference within 1e-4 ($note)',
    ({ a, b, expected }) => {
      const got = deltaE2000(a, b);
      expect(got).toBeCloseTo(expected, 4);
    },
  );
});

describe('deltaE2000: algebraic properties', () => {
  it('returns 0 for identical colors', () => {
    const c = lab(53.2, 80.1, 67.2);
    expect(deltaE2000(c, c)).toBe(0);
  });

  it('returns 0 for identical neutral (gray)', () => {
    const g = lab(50, 0, 0);
    expect(deltaE2000(g, g)).toBe(0);
  });

  it.each([
    { a: lab(50, 2.6772, -79.7751), b: lab(50, 0, -82.7485) },
    { a: lab(60.2574, -34.0099, 36.2677), b: lab(60.4626, -34.1751, 39.4387) },
    { a: lab(22.7233, 20.0904, -46.694), b: lab(23.0331, 14.973, -42.5619) },
  ])('is symmetric: dE(a,b) == dE(b,a) within 1e-10', ({ a, b }) => {
    const fwd = deltaE2000(a, b);
    const rev = deltaE2000(b, a);
    expect(Math.abs(fwd - rev)).toBeLessThan(1e-10);
  });

  it('is non-negative for arbitrary pairs', () => {
    const pairs: Array<[LAB, LAB]> = [
      [lab(0, 0, 0), lab(100, 0, 0)],
      [lab(50, -50, 50), lab(50, 50, -50)],
      [lab(73, -19, 1), lab(28, 5, -73)],
    ];
    for (const [a, b] of pairs) {
      expect(deltaE2000(a, b)).toBeGreaterThanOrEqual(0);
    }
  });
});
