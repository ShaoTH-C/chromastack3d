import type { RGB } from './conversion';
import { linearToRgb, rgbToLinear } from './conversion';
import type { Filament, KMCoefficients } from './mixing';

export interface LayerRT {
  r: number;
  t: number;
}

const TINY = 1e-9;

// solid PLA Basic reads between these, linear light
const SOLID_MIN = 0.05;
const SOLID_MAX = 0.95;
const S_AT_TD_1MM = 3;
const TD_MIN = 0.1;

export function layerRT(k: number, s: number, d: number): LayerRT {
  if (d <= 0) return { r: 0, t: 1 };
  if (s < TINY) return { r: 0, t: Math.exp(-k * d) };
  const ks = k / s;
  if (ks < 1e-7) return { r: (s * d) / (1 + s * d), t: 1 / (1 + s * d) };
  const a = 1 + ks;
  const b = Math.sqrt(ks * (ks + 2));
  const x = b * s * d;
  if (x > 40) return { r: 1 / (a + b), t: 0 };
  const sh = Math.sinh(x);
  const den = a * sh + b * Math.cosh(x);
  return { r: sh / den, t: b / den };
}

export function overlay(layer: LayerRT, under: number): number {
  return layer.r + (layer.t * layer.t * under) / (1 - layer.r * under);
}

export function filamentKM(f: Pick<Filament, 'color' | 'td' | 'tdRgb' | 'km'>): KMCoefficients {
  if (f.km) return f.km;
  const lin = rgbToLinear(f.color);
  const td = f.tdRgb ?? [f.td, f.td, f.td];
  const s = td.map((v) => S_AT_TD_1MM / Math.sqrt(Math.max(v, TD_MIN)));
  const k = [lin.r, lin.g, lin.b].map((c, i) => {
    const solid = Math.min(SOLID_MAX, Math.max(SOLID_MIN, c));
    return (((1 - solid) * (1 - solid)) / (2 * solid)) * s[i];
  });
  return { k: [k[0], k[1], k[2]], s: [s[0], s[1], s[2]] };
}

export function mixKM(parts: { km: KMCoefficients; share: number }[]): KMCoefficients {
  const sum = (pick: (c: KMCoefficients) => number) =>
    parts.reduce((acc, p) => acc + p.share * pick(p.km), 0);
  return {
    k: [sum((c) => c.k[0]), sum((c) => c.k[1]), sum((c) => c.k[2])],
    s: [sum((c) => c.s[0]), sum((c) => c.s[1]), sum((c) => c.s[2])],
  };
}

export function slabOver(km: KMCoefficients, mm: number, under: RGB): RGB {
  const u = rgbToLinear(under);
  return linearToRgb({
    r: overlay(layerRT(km.k[0], km.s[0], mm), u.r),
    g: overlay(layerRT(km.k[1], km.s[1], mm), u.g),
    b: overlay(layerRT(km.k[2], km.s[2], mm), u.b),
  });
}

export function solidColor(km: KMCoefficients): RGB {
  return slabOver(km, 1000, { r: 0, g: 0, b: 0 });
}
