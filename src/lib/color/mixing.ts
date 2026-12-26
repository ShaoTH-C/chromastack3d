import type { RGB } from './conversion';
import { linearToRgb, rgbToLinear } from './conversion';
import { filamentKM, layerRT, overlay } from './km';

export interface KMCoefficients {
  k: [number, number, number];
  s: [number, number, number];
}

export interface Filament {
  id: string;
  name: string;
  brand: string;
  color: RGB;
  td: number; // transmission distance in mm, as in HueForge
  tdRgb?: [number, number, number];
  tdRgbTransmissive?: [number, number, number];
  km?: KMCoefficients;
  calibratedAt?: number;
  hex: string;
}

export interface Layer {
  filamentId: string;
  thickness: number; // mm
}

export interface PrintSettings {
  base: RGB; // what the print lies on
  layerStep: number;
  // absent = 0.4
  nozzle?: number;
  colorLayers?: number;
  reliefMm?: number;
  // absent = beerLambert
  model?: 'beerLambert' | 'kubelkaMunk';
  viewingMode?: 'reflective' | 'transmissive';
  illuminant?: RGB;
  // face down, the last layer is printed first
  printFlipped?: boolean;
  addWhiteTop?: boolean;
  whiteTopThickness?: number;
  litWhite?: LitWhite;
}

export interface LitWhite {
  filamentId: string | null;
  mm: number;
}

const EPS = 1e-6;

export function resolveTdRgb(f: Filament): [number, number, number] {
  if (f.tdRgb) {
    return [
      Math.max(f.tdRgb[0], 0.01),
      Math.max(f.tdRgb[1], 0.01),
      Math.max(f.tdRgb[2], 0.01),
    ];
  }
  const t = Math.max(f.td, 0.01);
  return [t, t, t];
}

export function compositeStack(
  layers: Layer[],
  filaments: Map<string, Filament>,
  base: RGB,
): RGB {
  let r = srgbCh(base.r);
  let g = srgbCh(base.g);
  let b = srgbCh(base.b);

  for (const layer of layers) {
    if (layer.thickness <= EPS) continue;
    const f = filaments.get(layer.filamentId);
    if (!f) continue;

    const sLin = rgbToLinear(f.color);
    const [tdR, tdG, tdB] = resolveTdRgb(f);
    // EPS, or a channel at 0 is opaque at any thickness
    const tR = clampedPow(Math.max(sLin.r, EPS), layer.thickness / tdR);
    const tG = clampedPow(Math.max(sLin.g, EPS), layer.thickness / tdG);
    const tB = clampedPow(Math.max(sLin.b, EPS), layer.thickness / tdB);

    r = sLin.r * (1 - tR) + r * tR;
    g = sLin.g * (1 - tG) + g * tG;
    b = sLin.b * (1 - tB) + b * tB;
  }

  return linearToRgb({ r, g, b });
}

export function cumulativeStack(
  layers: Layer[],
  filaments: Map<string, Filament>,
  base: RGB,
): RGB[] {
  const out: RGB[] = [{ ...base }];
  let r = srgbCh(base.r);
  let g = srgbCh(base.g);
  let b = srgbCh(base.b);

  for (const layer of layers) {
    if (layer.thickness <= EPS) {
      out.push(linearToRgb({ r, g, b }));
      continue;
    }
    const f = filaments.get(layer.filamentId);
    if (!f) {
      out.push(linearToRgb({ r, g, b }));
      continue;
    }
    const sLin = rgbToLinear(f.color);
    const [tdR, tdG, tdB] = resolveTdRgb(f);
    const tR = clampedPow(Math.max(sLin.r, EPS), layer.thickness / tdR);
    const tG = clampedPow(Math.max(sLin.g, EPS), layer.thickness / tdG);
    const tB = clampedPow(Math.max(sLin.b, EPS), layer.thickness / tdB);
    r = sLin.r * (1 - tR) + r * tR;
    g = sLin.g * (1 - tG) + g * tG;
    b = sLin.b * (1 - tB) + b * tB;
    out.push(linearToRgb({ r, g, b }));
  }

  return out;
}

function srgbCh(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function clampedPow(base: number, exp: number): number {
  if (base <= 0) return 0;
  if (exp <= 0) return 1;
  return Math.pow(base, exp);
}

export function compositeStackKM(
  layers: Layer[],
  filaments: Map<string, Filament>,
  base: RGB,
): RGB {
  const steps = cumulativeStackKM(layers, filaments, base);
  return steps[steps.length - 1];
}

export function cumulativeStackKM(
  layers: Layer[],
  filaments: Map<string, Filament>,
  base: RGB,
): RGB[] {
  const out: RGB[] = [{ ...base }];
  let { r, g, b } = rgbToLinear(base);
  for (const layer of layers) {
    const f = filaments.get(layer.filamentId);
    if (f && layer.thickness > EPS) {
      const { k, s } = filamentKM(f);
      r = overlay(layerRT(k[0], s[0], layer.thickness), r);
      g = overlay(layerRT(k[1], s[1], layer.thickness), g);
      b = overlay(layerRT(k[2], s[2], layer.thickness), b);
    }
    out.push(linearToRgb({ r, g, b }));
  }
  return out;
}

import {
  compositeStackBLTransmissive,
  cumulativeStackBLTransmissive,
  compositeStackKMTransmissive,
  cumulativeStackKMTransmissive,
} from './transmissive';

export {
  compositeStackBLTransmissive,
  cumulativeStackBLTransmissive,
  compositeStackKMTransmissive,
  cumulativeStackKMTransmissive,
};

const WHITE_ILLUMINANT: RGB = { r: 1, g: 1, b: 1 };

export function composite(
  layers: Layer[],
  filaments: Map<string, Filament>,
  settings: Pick<PrintSettings, 'base' | 'model' | 'viewingMode' | 'illuminant' | 'litWhite'>,
): RGB {
  if (settings.viewingMode === 'transmissive') {
    const ill = settings.illuminant ?? WHITE_ILLUMINANT;
    if (settings.model === 'kubelkaMunk') {
      return compositeStackKMTransmissive(layers, filaments, ill, settings.litWhite);
    }
    return compositeStackBLTransmissive(layers, filaments, ill);
  }
  if (settings.model === 'kubelkaMunk') {
    return compositeStackKM(layers, filaments, settings.base);
  }
  return compositeStack(layers, filaments, settings.base);
}

export function cumulative(
  layers: Layer[],
  filaments: Map<string, Filament>,
  settings: Pick<PrintSettings, 'base' | 'model' | 'viewingMode' | 'illuminant' | 'litWhite'>,
): RGB[] {
  if (settings.viewingMode === 'transmissive') {
    const ill = settings.illuminant ?? WHITE_ILLUMINANT;
    if (settings.model === 'kubelkaMunk') {
      return cumulativeStackKMTransmissive(layers, filaments, ill, settings.litWhite);
    }
    return cumulativeStackBLTransmissive(layers, filaments, ill);
  }
  if (settings.model === 'kubelkaMunk') {
    return cumulativeStackKM(layers, filaments, settings.base);
  }
  return cumulativeStack(layers, filaments, settings.base);
}
