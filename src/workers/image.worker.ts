/// <reference lib="webworker" />

import type { PaletteBin, QuantizedImage, SourceImage } from '../lib/image/contract';
import { buildPalette, prepareGrid, type GridOptions } from '../lib/image/prepare';

export interface GridRequest {
  id: number;
  source?: SourceImage;
  paletteSize: number;
  grid: GridOptions;
}

export type GridMessage =
  | { type: 'grid'; id: number; grid: QuantizedImage }
  | { type: 'error'; id: number; message: string };

let source: SourceImage | null = null;
let palette: { size: number; bins: PaletteBin[] } | null = null;

const post = (m: GridMessage, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent<GridRequest>) => {
  const { id, paletteSize } = e.data;
  try {
    if (e.data.source) {
      source = e.data.source;
      palette = null;
    }
    if (!source) throw new Error('no picture');
    if (palette?.size !== paletteSize) palette = { size: paletteSize, bins: buildPalette(source, paletteSize) };
    const grid = prepareGrid(source, palette.bins, e.data.grid);
    const { pixelToBin, originalRgba, alphaMask, edgeShift } = grid;
    post({ type: 'grid', id, grid }, [pixelToBin.buffer, originalRgba.buffer, ...[alphaMask, edgeShift].flatMap((a) => (a ? [a.buffer] : []))]);
  } catch (err) {
    post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
  }
};
