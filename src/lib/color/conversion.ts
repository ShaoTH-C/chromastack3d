// hex, sRGB and Lab (D50) formulas from culori

export type RGB = { r: number; g: number; b: number }; // sRGB, 0..1
export type LAB = { l: number; a: number; b: number };

const HEX = /^#?(?:([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?|([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?)$/i;

export function hexToRgb(hex: string): RGB {
  const m = HEX.exec(hex);
  if (!m) return { r: 1, g: 1, b: 1 };
  const at = (i: number) => parseInt(m[i] ?? m[i + 3] + m[i + 3], 16) / 255;
  return { r: at(1), g: at(2), b: at(3) };
}

export function parseHex(text: string, short = false): string | null {
  const digits = text.trim().toLowerCase().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/)?.[1];
  if (!digits || (digits.length === 3 && !short)) return null;
  return `#${digits.length === 3 ? digits.replace(/./g, '$&$&') : digits}`;
}

export function rgbToHex(rgb: RGB): string {
  const byte = (v: number) => Math.round(clamp01(v || 0) * 255);
  return `#${((1 << 24) | (byte(rgb.r) << 16) | (byte(rgb.g) << 8) | byte(rgb.b)).toString(16).slice(1)}`;
}

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function rgbToLinear(rgb: RGB): RGB {
  return { r: srgbToLinear(rgb.r), g: srgbToLinear(rgb.g), b: srgbToLinear(rgb.b) };
}
export function linearToRgb(rgb: RGB): RGB {
  return {
    r: clamp01(linearToSrgb(rgb.r)),
    g: clamp01(linearToSrgb(rgb.g)),
    b: clamp01(linearToSrgb(rgb.b)),
  };
}

const LAB_K = 24389 / 27;
const LAB_E = 216 / 24389;
const D50_X = 0.3457 / 0.3585;
const D50_Z = (1 - 0.3457 - 0.3585) / 0.3585;
const labF = (v: number) => (v > LAB_E ? Math.cbrt(v) : (LAB_K * v + 16) / 116);

export function rgbToLab({ r, g, b }: RGB): LAB {
  const lab = linearToLab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
  return r === g && g === b ? { l: lab.l, a: 0, b: 0 } : lab;
}

const labF3 = (v: number) => (v ** 3 > LAB_E ? v ** 3 : (116 * v - 16) / LAB_K);

export function labToRgb({ l, a, b }: LAB): RGB {
  const fy = (l + 16) / 116;
  const x = labF3(a / 500 + fy) * D50_X;
  const y = labF3(fy);
  const z = labF3(fy - b / 200) * D50_Z;
  return linearToRgb({
    r: x * 3.1341359569958707 - y * 1.6173863321612538 - 0.4906619460083532 * z,
    g: x * -0.978795502912089 + y * 1.916254567259524 + 0.03344273116131949 * z,
    b: x * 0.07195537988411677 - y * 0.2289768264158322 + 1.405386058324125 * z,
  });
}

export function linearToLab(r: number, g: number, b: number): LAB {
  r = clamp01(r);
  g = clamp01(g);
  b = clamp01(b);
  const x = labF((0.436065742824811 * r + 0.3851514688337912 * g + 0.14307845442264197 * b) / D50_X);
  const y = labF(0.22249319175623702 * r + 0.7168870538238823 * g + 0.06061979053616537 * b);
  const z = labF((0.013923904500943465 * r + 0.09708128566574634 * g + 0.7140993584005155 * b) / D50_Z);
  return { l: 116 * y - 16, a: 500 * (x - y), b: 200 * (y - z) };
}

export function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
