import type { BatchSolveResult } from '../image/contract';

type Scored = Pick<BatchSolveResult, 'amsSlots' | 'meanDeltaE' | 'maxDeltaE'>;

export type PickVerdict = 'better' | 'nearTie' | 'worseMax' | 'keep';

const MIN_GAIN = 0.5;
const MIN_GAIN_SHARE = 0.05;

const MAX_LOSS = 2;
const MAX_LOSS_SHARE = 0.2;
const BIG_GAIN_SHARE = 0.3;

const HINT_GAIN = 1;
const HINT_GAIN_SHARE = 0.15;

export function judgePick(current: Scored | null, best: Scored): PickVerdict {
  if (!current) return 'better';
  const gain = current.meanDeltaE - best.meanDeltaE;
  // the UI would show it as 0.0
  if (gain < 0.05 || spools(current) === spools(best)) return 'keep';
  if (gain < Math.max(MIN_GAIN, MIN_GAIN_SHARE * current.meanDeltaE)) return 'nearTie';
  if (gain >= BIG_GAIN_SHARE * current.meanDeltaE) return 'better';
  const loss = best.maxDeltaE - current.maxDeltaE;
  if (loss > Math.max(MAX_LOSS, MAX_LOSS_SHARE * current.maxDeltaE)) return 'worseMax';
  return 'better';
}

export function worthHint(current: Scored, best: Scored): boolean {
  const gain = current.meanDeltaE - best.meanDeltaE;
  return (
    judgePick(current, best) === 'better' &&
    gain >= Math.max(HINT_GAIN, HINT_GAIN_SHARE * current.meanDeltaE)
  );
}

const spools = (r: Scored) => [...new Set(r.amsSlots.filter(Boolean))].sort().join('|');
