import { describe, expect, it } from 'vitest';
import { hexToRgb, rgbToLab, type LAB } from '../conversion';
import { deltaE2000 } from '../deltaE';
import { hueCast, sameHue } from '../hueCast';

const lab = (hex: string) => rgbToLab(hexToRgb(hex));
const castOf = (target: string, print: string) => {
  const { l, a, b } = lab(print);
  return hueCast(lab(target))(l, a, b);
};

describe('hueCast', () => {
  it('turns black from the dark blue ΔE prefers to a lighter gray', () => {
    const cost = (print: string) => deltaE2000(lab('#101412'), lab(print)) + castOf('#101412', print);
    expect(deltaE2000(lab('#101412'), lab('#445f8c'))).toBeLessThan(deltaE2000(lab('#101412'), lab('#767676')));
    expect(cost('#767676')).toBeLessThan(cost('#445f8c'));
  });

  it('asks nothing of a print as dark as its target', () => {
    expect(castOf('#445f8c', '#101412')).toBe(0);
    expect(castOf('#808080', '#6a6f9f')).toBe(0);
  });

  it('leaves the hue of the target alone, whatever its lightness', () => {
    const at = (l: number, c: number): LAB => ({ l, a: c * Math.cos(1.9), b: c * Math.sin(1.9) });
    for (const c of [10, 20, 30]) expect(hueCast(at(15, c))(60, at(60, c).a, at(60, c).b)).toBe(0);
  });

  it('grows with the chroma the target does not have', () => {
    const black = hueCast({ l: 5, a: 0, b: 0 });
    const costs = [5, 12, 20, 30].map((c) => black(45, 0, -c));
    expect(costs[0]).toBe(0);
    for (let i = 1; i < costs.length; i++) expect(costs[i]).toBeGreaterThan(costs[i - 1]);
  });
});

it('keeps leaves from turning teal, and a teal target as it is', () => {
  for (const leaf of ['#0f2d11', '#547254', '#7b8577']) {
    expect(castOf(leaf, '#618075') - castOf(leaf, '#638b5c')).toBeGreaterThan(3);
  }
  expect(castOf('#4b7a78', '#618075')).toBe(0);
  expect(castOf('#808080', '#618075')).toBe(0);
  expect(castOf('#e4f1de', '#f2f3f4')).toBe(0);
});

it('sameHue tells green from teal at any lightness', () => {
  expect(sameHue(lab('#638b5c'), lab('#0f2d11'))).toBe(true);
  expect(sameHue(lab('#638b5c'), lab('#618075'))).toBe(false);
  expect(sameHue(lab('#638b5c'), lab('#8b5c63'))).toBe(false);
});
