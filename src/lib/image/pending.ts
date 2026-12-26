import type { BatchSolveResult, QuantizedImage } from './contract';

export interface PipelineState {
  imageStatus: 'idle' | 'decoding' | 'preparing' | 'error';
  quantized: QuantizedImage | null;
  batch: BatchSolveResult | null;
  batchSolving: boolean;
  batchFailed: boolean;
  physicalWidth: number;
  physicalHeight: number;
  amsSlots: (string | null)[];
}

export function gridIsFor(
  q: Pick<QuantizedImage, 'width' | 'height' | 'cellMm'>,
  physicalWidth: number,
  physicalHeight: number,
): boolean {
  if (q.cellMm === undefined) return true;
  const cell = Math.sqrt((physicalWidth / q.width) * (physicalHeight / q.height));
  return Math.abs(cell - q.cellMm) <= 1e-6 * cell;
}

export function stillWorking(s: PipelineState): boolean {
  if (s.imageStatus === 'decoding' || s.imageStatus === 'preparing' || s.batchSolving) return true;
  if (s.imageStatus === 'error' || !s.quantized) return false;
  if (!gridIsFor(s.quantized, s.physicalWidth, s.physicalHeight)) return true;
  return !s.batch && !s.batchFailed && s.amsSlots.some(Boolean);
}
