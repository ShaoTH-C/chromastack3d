import { rgbToLab, type LAB, type RGB } from '../color/conversion';
import { deltaE2000 } from '../color/deltaE';
import { hueCast } from '../color/hueCast';
import { mixKM, slabOver } from '../color/km';
import type { KMCoefficients } from '../color/mixing';

export const SHELL_MM = 1.6;
export const MAX_CYCLE = 6;
export const MAX_RUN = 3;
// ΔE per extra layer, and per extra filament
const CYCLE_COST = 0.15;
const FILAMENT_COST = 2;
// lcm of 1..6
const PERIOD = 60;

export interface WallCandidate {
  counts: number[];
  predicted: RGB;
  lab: LAB;
  cost: number;
}

export interface WallMix {
  counts: number[];
  predicted: RGB;
  deltaE: number;
}

export function wallColor(kms: KMCoefficients[], counts: number[], backing: RGB): RGB {
  const total = counts.reduce((a, b) => a + b, 0);
  const parts = counts
    .map((c, i) => ({ km: kms[i], share: c / total }))
    .filter((p) => p.share > 0);
  return slabOver(mixKM(parts), SHELL_MM, backing);
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export function wallCandidates(kms: KMCoefficients[], backing: RGB): WallCandidate[] {
  const out: WallCandidate[] = [];
  const counts = new Array<number>(kms.length).fill(0);
  const visit = (i: number, left: number, total: number) => {
    if (i === kms.length - 1) {
      counts[i] = left;
      const used = counts.filter((c) => c > 0).length;
      const mixed = used > 1;
      if (counts.reduce(gcd) !== 1) return;
      if (mixed && counts.some((c) => c > MAX_RUN * (total - c))) return;
      const predicted = wallColor(kms, counts, backing);
      out.push({
        counts: counts.slice(),
        predicted,
        lab: rgbToLab(predicted),
        cost: CYCLE_COST * (total - 1) + FILAMENT_COST * (used - 1),
      });
      return;
    }
    for (let c = 0; c <= left; c++) {
      counts[i] = c;
      visit(i + 1, left - c, total);
    }
  };
  for (let total = 1; total <= MAX_CYCLE; total++) visit(0, total, total);
  return out;
}

export function pickWallMix(target: RGB, candidates: WallCandidate[]): WallMix {
  const lab = rgbToLab(target);
  const cast = hueCast(lab);
  let best = candidates[0];
  let bestDe = Infinity;
  let bestScore = Infinity;
  for (const c of candidates) {
    const de = deltaE2000(lab, c.lab);
    const score = de + c.cost + cast(c.lab.l, c.lab.a, c.lab.b);
    if (score < bestScore) {
      bestScore = score;
      bestDe = de;
      best = c;
    }
  }
  return { counts: best.counts, predicted: best.predicted, deltaE: bestDe };
}

function orderings(counts: number[]): number[][] {
  const total = counts.reduce((a, b) => a + b, 0);
  const left = counts.slice();
  const seq: number[] = [];
  const out: number[][] = [];
  const visit = () => {
    if (seq.length === total) {
      out.push(seq.slice());
      return;
    }
    for (let f = 0; f < left.length; f++) {
      if (left[f] === 0) continue;
      left[f]--;
      seq.push(f);
      visit();
      seq.pop();
      left[f]++;
    }
  };
  visit();
  return out;
}

export function longestRun(cycle: number[]): number {
  const n = cycle.length;
  if (cycle.every((f) => f === cycle[0])) return n;
  let best = 1;
  let run = 1;
  for (let i = 1; i < 2 * n; i++) {
    run = cycle[i % n] === cycle[(i - 1) % n] ? run + 1 : 1;
    if (run > best) best = run;
  }
  return best;
}

export function arrangeCycles(mixes: { counts: number[]; weight: number }[]): number[][] {
  const sets = new Uint8Array(PERIOD);
  const cycles: number[][] = new Array(mixes.length);
  const single = (m: { counts: number[] }) => m.counts.filter((c) => c > 0).length === 1;
  const order = mixes
    .map((_, i) => i)
    .sort((a, b) => Number(single(mixes[b])) - Number(single(mixes[a])) || mixes[b].weight - mixes[a].weight);
  for (const i of order) {
    const all = orderings(mixes[i].counts);
    const runs = all.map(longestRun);
    const allowed = Math.max(2, Math.min(...runs));
    let best: number[] = all[0];
    let bestAdded = Infinity;
    let bestSwaps = Infinity;
    all.forEach((cycle, c) => {
      if (runs[c] > allowed && cycle.length > 1) return;
      let added = 0;
      for (let k = 0; k < PERIOD; k++) {
        if (!(sets[k] & (1 << cycle[k % cycle.length]))) added++;
      }
      let swaps = 0;
      for (let k = 0; k < cycle.length; k++) {
        if (cycle[k] !== cycle[(k + 1) % cycle.length]) swaps++;
      }
      if (added < bestAdded || (added === bestAdded && swaps < bestSwaps)) {
        best = cycle;
        bestAdded = added;
        bestSwaps = swaps;
      }
    });
    cycles[i] = best;
    for (let k = 0; k < PERIOD; k++) sets[k] |= 1 << best[k % best.length];
  }
  return cycles;
}

export function countToolChanges(layers: ArrayLike<number>): number {
  let cost: Map<number, number> | null = null;
  for (let k = 0; k < layers.length; k++) {
    const mask = layers[k];
    if (!mask) continue;
    const present: number[] = [];
    for (let f = 0; f < 8; f++) if (mask & (1 << f)) present.push(f);
    const n = present.length;
    const prev: Map<number, number> | null = cost;
    cost = new Map<number, number>();
    for (const last of present) {
      if (!prev) {
        cost.set(last, n - 1);
        continue;
      }
      let best = Infinity;
      for (const [f, c] of prev) {
        const swaps = mask & (1 << f) && (f !== last || n === 1) ? n - 1 : n;
        best = Math.min(best, c + swaps);
      }
      cost.set(last, best);
    }
  }
  return cost ? Math.min(...cost.values()) : 0;
}
