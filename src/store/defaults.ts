import { hexToRgb } from '../lib/color/conversion';
import type { PrintSettings } from '../lib/color/mixing';
import { snapBaseThickness, snapCapThickness } from '../lib/export/printPlan';
import type { SourceImage } from '../lib/image/contract';
import { DEFAULT_COLOR_LAYERS } from '../lib/optimizer/stackTable';
import { DEFAULT_NOZZLE, firstLayer, flatStep, layerSteps, meshStep, nearest } from '../lib/slicer';

// Light = the desk the measured boards were photographed on
export const SURFACES = { light: hexToRgb('#eeeeee'), dark: hexToRgb('#2b2b2b') };

export const DEFAULT_SETTINGS: PrintSettings = {
  base: SURFACES.light,
  layerStep: flatStep(),
  nozzle: DEFAULT_NOZZLE,
  colorLayers: DEFAULT_COLOR_LAYERS,
  reliefMm: 0,
  model: 'kubelkaMunk',
  viewingMode: 'reflective',
  illuminant: { r: 1, g: 1, b: 1 },
  printFlipped: false,
  addWhiteTop: false,
  whiteTopThickness: 0.4,
};

// 0.2 + 8 * 0.08
export const DEFAULT_BASE_THICKNESS = 0.84;
export const BASE_MAX_MM = 1.6;
export const DEFAULT_PRINT_LONG_SIDE = 80;

export const PRINT_SIZE_MIN = 10;
export const PRINT_SIZE_MAX = 256;
export const PITCH_MIN = 0.15;
export const PITCH_MAX = 2;
export const COLOR_LAYERS_MIN = 3;
export const COLOR_LAYERS_MAX = 8;
export const RELIEF_MAX_MM = 3;
export const SWATCH_DIAMETER_MIN = 10;
export const SWATCH_DIAMETER_MAX = 120;

export const PALETTE_MAX = 64;
export const DEFAULT_PALETTE_SIZE = 32;

export const DEFAULT_TARGET = '#8b5fbf';
// the default spools reach all of these within ΔE 3
export const TARGET_PRESETS = [
  DEFAULT_TARGET,
  '#ec4899',
  '#3b82f6',
  '#61b780',
  '#ecc04a',
  '#ea8168',
  '#4d896e',
  '#a0d5f1',
];

export type PrintLook = Pick<
  PrintSettings,
  'viewingMode' | 'illuminant' | 'reliefMm' | 'printFlipped' | 'addWhiteTop' | 'whiteTopThickness'
> & { baseThickness: number };

export function lookOf(s: PrintSettings, baseThickness: number): PrintLook {
  const { viewingMode, illuminant, reliefMm, printFlipped, addWhiteTop, whiteTopThickness } = s;
  return { viewingMode, illuminant, reliefMm, printFlipped, addWhiteTop, whiteTopThickness, baseThickness };
}

export function baseOnGrid(mm: number, s: PrintSettings): number {
  return snapBaseThickness(mm, s.layerStep, s.printFlipped, firstLayer(s.nozzle));
}

export function baseInRange(mm: number, s: PrintSettings): number {
  return baseOnGrid(Math.min(mm, BASE_MAX_MM), s);
}

export const LOOK_KEYS: (keyof PrintSettings)[] = [
  'viewingMode',
  'illuminant',
  'reliefMm',
  'printFlipped',
  'addWhiteTop',
  'whiteTopThickness',
];

export function clampOr(v: unknown, lo: number, hi: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
}

export function settingsInRange(s: PrintSettings): PrintSettings {
  return {
    ...s,
    colorLayers: Math.round(clampOr(s.colorLayers, COLOR_LAYERS_MIN, COLOR_LAYERS_MAX, DEFAULT_COLOR_LAYERS)),
    reliefMm: clampOr(s.reliefMm, 0, RELIEF_MAX_MM, 0),
    whiteTopThickness: snapCapThickness(clampOr(s.whiteTopThickness, 0, 3, 0.4), s.layerStep),
  };
}

export function onNozzle(s: PrintSettings, nozzle = DEFAULT_NOZZLE): PrintSettings {
  if ((s.nozzle ?? DEFAULT_NOZZLE) === nozzle) return s;
  const layerStep = s.layerStep === flatStep(s.nozzle) ? flatStep(nozzle) : nearest(layerSteps(nozzle), s.layerStep);
  return settingsInRange({ ...s, nozzle, layerStep });
}

export function baseOnNozzle(mm: number, from: PrintSettings, to: PrintSettings): number {
  return baseInRange(mm === baseOnGrid(DEFAULT_BASE_THICKNESS, from) ? DEFAULT_BASE_THICKNESS : mm, to);
}

export interface PixelGrid {
  printPitch: number;
  minRegionMm2: number;
}

export const defaultGrid = (nozzle = DEFAULT_NOZZLE): PixelGrid => ({
  printPitch: nozzle,
  minRegionMm2: Math.round(625 * nozzle ** 2) / 100,
});
export const finestPitch = (nozzle = DEFAULT_NOZZLE) => Math.round(75 * nozzle) / 100;

export function gridOnNozzle(g: PixelGrid, from?: number, to?: number): PixelGrid {
  const [was, now] = [defaultGrid(from), defaultGrid(to)];
  return {
    printPitch: g.printPitch === was.printPitch ? now.printPitch : Math.max(finestPitch(to), g.printPitch),
    minRegionMm2: g.minRegionMm2 === was.minRegionMm2 ? now.minRegionMm2 : g.minRegionMm2,
  };
}

export function printGridOnNozzle(g: PixelGrid & { meshLayerMm: number }, from?: number, to?: number) {
  return {
    ...gridOnNozzle(g, from, to),
    meshLayerMm: g.meshLayerMm === meshStep(from) ? meshStep(to) : nearest(layerSteps(to), g.meshLayerMm),
  };
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const clampSize = (v: number) => Math.max(PRINT_SIZE_MIN, Math.min(PRINT_SIZE_MAX, v));

export function fitPrintSize(
  size: { width?: number; height?: number },
  curW: number,
  curH: number,
  source: Pick<SourceImage, 'width' | 'height'> | null,
): { physicalWidth: number; physicalHeight: number } {
  const w = size.width ?? curW;
  const h = size.height ?? curH;
  if (!source || !(source.width > 0 && source.height > 0)) {
    return { physicalWidth: clampSize(round1(w)), physicalHeight: clampSize(round1(h)) };
  }
  const ratio = source.height / source.width;
  const byHeight = size.width === undefined && size.height !== undefined;
  const [fw, fh] = byHeight ? [h / ratio, h] : [w, w * ratio];
  const long = Math.max(fw, fh);
  const short = Math.min(fw, fh);
  const k =
    long > PRINT_SIZE_MAX ? PRINT_SIZE_MAX / long : short < PRINT_SIZE_MIN ? PRINT_SIZE_MIN / short : 1;
  if (byHeight) {
    const ph = clampSize(round1(fh * k));
    return { physicalWidth: clampSize(round1(ph / ratio)), physicalHeight: ph };
  }
  const pw = clampSize(round1(fw * k));
  return { physicalWidth: pw, physicalHeight: clampSize(round1(pw * ratio)) };
}
