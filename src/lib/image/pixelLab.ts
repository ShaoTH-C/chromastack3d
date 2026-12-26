import { linearToLab, linearToSrgb, srgbToLinear } from '../color/conversion';

const XN = 0.95047;
const ZN = 1.08883;
const EPS = 216 / 24389;
const KAPPA = 24389 / 27;
const STEPS = 4095;

const TO_LINEAR = /*#__PURE__*/ Float64Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
const TO_SRGB = /*#__PURE__*/ Uint8Array.from({ length: STEPS + 1 }, (_, i) =>
  Math.round(linearToSrgb(i / STEPS) * 255),
);

const f = (t: number) => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);
const fInv = (t: number) => (t * t * t > EPS ? t * t * t : (116 * t - 16) / KAPPA);
const to8 = (v: number) => TO_SRGB[v <= 0 ? 0 : v >= 1 ? STEPS : Math.round(v * STEPS)];

// r, g, b are whole numbers 0 to 255
export function pixelToLab(r: number, g: number, b: number, out: Float32Array, at: number): void {
  const rl = TO_LINEAR[r];
  const gl = TO_LINEAR[g];
  const bl = TO_LINEAR[b];
  const fx = f((0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / XN);
  const fy = f(0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl);
  const fz = f((0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / ZN);
  out[at] = 116 * fy - 16;
  out[at + 1] = 500 * (fx - fy);
  out[at + 2] = 200 * (fy - fz);
}

// D50 like the solver, pixelToLab is D65
export function solverLightness(r: number, g: number, b: number): number {
  return linearToLab(TO_LINEAR[r], TO_LINEAR[g], TO_LINEAR[b]).l;
}

export function labToPixel(l: number, a: number, b: number, rgba: Uint8ClampedArray, at: number): void {
  const fy = (l + 16) / 116;
  const x = XN * fInv(a / 500 + fy);
  const y = fInv(fy);
  const z = ZN * fInv(fy - b / 200);
  rgba[at] = to8(3.2404542 * x - 1.5371385 * y - 0.4985314 * z);
  rgba[at + 1] = to8(-0.969266 * x + 1.8760108 * y + 0.041556 * z);
  rgba[at + 2] = to8(0.0556434 * x - 0.2040259 * y + 1.0572252 * z);
}
