import type { RGB } from '../color/conversion';
import type { Filament, Layer, PrintSettings } from '../color/mixing';

export interface PaletteBin {
  id: string;
  color: RGB;
  hex: string;
  weight: number;
  pixelCount: number;
  own?: { color: RGB; hex: string };
  // id of the leaf colour around it, gives the hue when this dark is out of reach
  host?: string;
}

export interface SourceImage {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  name?: string;
  fileWidth?: number;
  fileHeight?: number;
}

export interface QuantizedImage {
  width: number;
  height: number;
  bins: PaletteBin[];
  pixelToBin: Uint16Array;
  originalRgba: Uint8ClampedArray;
  alphaMask?: Uint8Array;
  cellMm?: number;
  edgeShift?: EdgeShift;
}

// per cell the right edge, then the bottom one, positive to the right or down
export type EdgeShift = Int8Array;
export const NO_EDGE_SHIFT = -128;
export const EDGE_SHIFT_UNIT = 200;

export interface QuantizeOptions {
  paletteSize?: number;
  maxIterations?: number;
  onProgress?: (fraction: number) => void;
}

export interface BatchBinRecipe {
  binId: string;
  layers: Layer[];
  predicted: RGB;
  deltaE: number;
  totalHeight: number;
}

export interface BatchSolveRequest {
  bins: { id: string; target: RGB; weight: number; host?: string }[];
  candidates: Filament[];
  forceSlots?: (string | null)[];
  baseFilamentId: string | null;
  baseThickness: number; // mm, under a full set of color layers
  settings: PrintSettings;
  weighting?: 'equal' | 'weighted';
}

export interface BatchSolveResult {
  amsSlots: (string | null)[];
  recipes: BatchBinRecipe[];
  meanDeltaE: number;
  maxDeltaE: number;
  durationMs: number;
}

export interface HeightMap {
  width: number;
  height: number;
  physicalWidth: number;
  physicalHeight: number;
  pixelToBin: Uint16Array;
  binRecipes: Map<string, BatchBinRecipe>;
  alphaMask?: Uint8Array;
  edgeShift?: EdgeShift;
}

export interface NamedColor {
  name: string;
  hex: string;
  system: 'pantone' | 'ral' | 'css' | 'custom';
  desc?: string;
}
