import type { Filament, PrintSettings } from '../color/mixing';
import type { BatchSolveRequest, PaletteBin } from '../image/contract';

export interface BatchSolveInputs {
  filaments: Filament[];
  amsSlots: (string | null)[];
  baseFilamentId: string | null;
  baseThickness: number;
  settings: PrintSettings;
}

export function buildBatchRequest(
  inputs: BatchSolveInputs,
  bins: BatchSolveRequest['bins'],
  pickFrom?: string[],
): BatchSolveRequest {
  const { settings, baseFilamentId } = inputs;
  const allowed = new Set(pickFrom ?? inputs.amsSlots.filter((s): s is string => !!s));
  if (baseFilamentId) allowed.add(baseFilamentId);
  return {
    bins,
    candidates: inputs.filaments.filter((f) => allowed.has(f.id)),
    forceSlots: pickFrom ? undefined : inputs.amsSlots.slice(),
    baseFilamentId,
    baseThickness: inputs.baseThickness,
    // the cap goes on after solving, it must not trigger a new solve
    settings: { ...settings, addWhiteTop: undefined, whiteTopThickness: undefined },
    weighting: 'weighted',
  };
}

export function binTargets(bins: PaletteBin[]): BatchSolveRequest['bins'] {
  // a colour picked by hand prints as picked, and only there
  const picked = new Set(bins.filter((b) => b.own).map((b) => b.id));
  return bins.map((b) => ({
    id: b.id,
    target: b.color,
    weight: b.weight,
    ...(b.host && !picked.has(b.id) && !picked.has(b.host) && { host: b.host }),
  }));
}

// no bin weights in the key, they only move the mean
export function solveKey(inputs: BatchSolveInputs, bins: PaletteBin[]): string {
  const colors = binTargets(bins).map((b, i) => [b.id, bins[i].hex, b.host]);
  return JSON.stringify([colors, buildBatchRequest(inputs, [])]);
}

export function alignSlots(
  picked: (string | null)[],
  current: (string | null)[],
  slotCount = 4,
): (string | null)[] {
  const want = [...new Set(picked.filter((s): s is string => !!s))].slice(0, slotCount);
  const out: (string | null)[] = new Array(slotCount).fill(null);
  current.slice(0, slotCount).forEach((id, i) => {
    if (id && want.includes(id) && !out.includes(id)) out[i] = id;
  });
  for (const id of want) {
    if (out.includes(id)) continue;
    const free = out.indexOf(null);
    if (free >= 0) out[free] = id;
  }
  return out;
}
