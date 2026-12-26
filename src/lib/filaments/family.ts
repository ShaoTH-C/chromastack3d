import { hexToRgb } from '../color/conversion';

export const FAMILIES = ['red', 'yellow', 'green', 'blue', 'purple', 'neutral'] as const;
export type Family = (typeof FAMILIES)[number];

const BOUNDS: [number, Family][] = [
  [15, 'red'],
  [70, 'yellow'],
  [170, 'green'],
  [250, 'blue'],
  [345, 'purple'],
  [360, 'red'],
];

export function colorFamily(hex: string): Family {
  const { r, g, b } = hexToRgb(hex);
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  if (max < 0.15 || span < 0.15 * max) return 'neutral';
  const sixth = max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  const hue = sixth * 60;
  return BOUNDS.find(([end]) => hue < end)![1];
}
