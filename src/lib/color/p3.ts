import { srgbToLinear } from './conversion';

type Triple = [number, number, number];

// linear light, both on D65
export const SRGB_TO_P3 = [
  [0.8224621, 0.177538, 0],
  [0.0331941, 0.9668058, 0],
  [0.0170827, 0.0723974, 0.9105199],
];
export const P3_TO_SRGB = [
  [1.2249401, -0.2249404, 0],
  [-0.0420569, 1.0420571, 0],
  [-0.0196376, -0.0786361, 1.0982735],
];

export const times = (m: number[][], c: ArrayLike<number>): Triple => [
  m[0][0] * c[0] + m[0][1] * c[1] + m[0][2] * c[2],
  m[1][0] * c[0] + m[1][1] * c[1] + m[1][2] * c[2],
  m[2][0] * c[0] + m[2][1] * c[1] + m[2][2] * c[2],
];

const SLACK = 0.01;
const SHARE = 0.0005;

// P3 pixels, RGBA
export function outsideSrgb(data: Uint8ClampedArray): boolean {
  const linear = Float64Array.from({ length: 256 }, (_, v) => srgbToLinear(v / 255));
  const pixels = data.length / 4;
  const step = Math.max(1, Math.floor(pixels / 200_000));
  let seen = 0;
  let out = 0;
  for (let i = 0; i < pixels; i += step) {
    const o = i * 4;
    const c = times(P3_TO_SRGB, [linear[data[o]], linear[data[o + 1]], linear[data[o + 2]]]);
    if (Math.min(...c) < -SLACK || Math.max(...c) > 1 + SLACK) out++;
    seen++;
  }
  return out > SHARE * seen;
}
