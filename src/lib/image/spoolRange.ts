import { buildBatchRequest, type BatchSolveInputs } from '../optimizer/batchRequest';
import { buildStackTable, withLitWhite } from '../optimizer/stackTable';
import type { Span } from './tone';

export function printableLightness(inputs: BatchSolveInputs): Span | null {
  const req = buildBatchRequest(inputs, []);
  const byId = new Map(req.candidates.map((f) => [f.id, f]));
  const base = (req.baseFilamentId && byId.get(req.baseFilamentId)) || null;
  const colors = [...new Set(inputs.amsSlots)].flatMap((id) => byId.get(id ?? '') ?? []);
  if (colors.length === 0) return null;

  // same white and relief as in solveBatch
  const settings = withLitWhite({ base, baseMm: req.baseThickness, settings: req.settings, level: true });
  const thicker =
    base && (settings.viewingMode === 'transmissive' || !settings.printFlipped)
      ? Math.round((settings.reliefMm ?? 0) / settings.layerStep)
      : 0;
  const span = { lo: Infinity, hi: -Infinity };
  for (const extra of new Set([0, thicker])) {
    const baseMm = req.baseThickness + extra * settings.layerStep;
    const { l, size } = buildStackTable({ colors, base, baseMm, settings, level: true });
    for (let i = 0; i < size; i++) {
      span.lo = Math.min(span.lo, l[i]);
      span.hi = Math.max(span.hi, l[i]);
    }
  }
  return span;
}
