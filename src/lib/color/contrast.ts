// WCAG 2

import { hexToRgb, rgbToLinear, type RGB } from './conversion';

export function luminance(c: RGB): number {
  const { r, g, b } = rgbToLinear(c);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const BLACK = '#000000';
const WHITE = '#ffffff';

export function inkOn(hex: string): string {
  const bg = hexToRgb(hex);
  return contrast(bg, hexToRgb(BLACK)) >= contrast(bg, hexToRgb(WHITE)) ? BLACK : WHITE;
}
