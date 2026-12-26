import { describe, expect, it } from 'vitest';
import { colorFamily } from '../family';

describe('colorFamily', () => {
  it.each([
    ['#c12e1f', 'red'],
    ['#9d2235', 'red'],
    ['#ff6a13', 'yellow'],
    ['#f4ee2a', 'yellow'],
    ['#00ae42', 'green'],
    ['#0086d6', 'blue'],
    ['#0a2989', 'blue'],
    ['#5e43b7', 'purple'],
    ['#ec008c', 'purple'],
    ['#ffffff', 'neutral'],
    ['#000000', 'neutral'],
    ['#8e9089', 'neutral'],
    ['#f7e6de', 'neutral'],
  ])('%s is %s', (hex, family) => {
    expect(colorFamily(hex)).toBe(family);
  });
});
