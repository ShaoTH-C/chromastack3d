import { rgbToLab, type LAB } from '../color/conversion';
import { deltaE2000 } from '../color/deltaE';
import { hueCast, sameHue } from '../color/hueCast';
import { composite, type Filament } from '../color/mixing';
import type { BatchBinRecipe, BatchSolveRequest, BatchSolveResult } from '../image/contract';
import { idOrder } from './solveRecipe';
import { buildStackTable, DEFAULT_COLOR_LAYERS, nearestStack, withLitWhite, type StackTable } from './stackTable';
import { stackTables } from './tableCache';

const AMS_SLOTS = 4;
const RANK_LAYERS = 5;
const RANK_SHORTLIST = 6;
const FINALISTS = 3;
const MAX_PALETTES = 1500;
const SHADE_CHROMA = 14;
const SHADOW_CONTRAST = 10;
const GOOD_MATCH = 8;

interface BinWork {
  id: string;
  lab: LAB;
  weight: number;
  host?: string;
}

export interface BatchLook {
  level?: boolean;
}

export function solveBatch(
  req: BatchSolveRequest,
  onProgress?: (fraction: number) => void,
  { level = true }: BatchLook = {},
): BatchSolveResult {
  const t0 = performance.now();
  const weighted = req.weighting === 'weighted';
  const bins = req.bins.map((b) => ({
    id: b.id,
    lab: rgbToLab(b.target),
    weight: weighted ? Math.max(b.weight, 0) : 1,
    host: b.host,
  }));
  const byId = new Map(req.candidates.map((f) => [f.id, f]));
  const base = (req.baseFilamentId && byId.get(req.baseFilamentId)) || null;

  const done = (slots: (string | null)[], recipes: BatchBinRecipe[]): BatchSolveResult => {
    onProgress?.(1);
    return {
      amsSlots: padSlots(slots),
      recipes,
      meanDeltaE: weightedMean(recipes.map((r) => r.deltaE), bins.map((b) => b.weight)),
      maxDeltaE: recipes.reduce((m, r) => Math.max(m, r.deltaE), 0),
      durationMs: performance.now() - t0,
    };
  };

  if (req.forceSlots?.length) {
    const slots = req.forceSlots.map((id) => (id && byId.has(id) ? id : null));
    const loaded = [...new Set(slots)].filter((id): id is string => !!id).map((id) => byId.get(id)!);
    return done(slots, solveBins(req, bins, base, loaded, level).recipes);
  }

  const palettes = rankPalettes(req, bins, base, [...byId.values()], level, (f) => onProgress?.(0.9 * f));
  const solved = palettes.map((colors) => ({ colors, ...solveBins(req, bins, base, colors, level) }));
  const best = solved.reduce((a, b) => (b.cost < a.cost ? b : a));
  return done(best.colors.map((f) => f.id), best.recipes);
}

function solveBins(
  req: BatchSolveRequest,
  bins: BinWork[],
  base: Filament | null,
  loaded: Filament[],
  level: boolean,
): { recipes: BatchBinRecipe[]; cost: number } {
  const settings = withLitWhite({ base, baseMm: req.baseThickness, settings: req.settings, level });
  const colors = [...loaded].sort(idOrder);
  const filaments = new Map((base ? [base, ...colors] : colors).map((f) => [f.id, f]));
  const step = settings.layerStep;
  const backlit = settings.viewingMode === 'transmissive';
  const relief = level && base && (backlit || !settings.printFlipped) ? (settings.reliefMm ?? 0) : 0;
  const extraMax = Math.round(relief / step);

  // the cache may drop one while the other heights are scanned
  const tables = new Map<number, StackTable>();
  const tableAt = (extra: number) => {
    let t = tables.get(extra);
    if (!t) {
      t = stackTables.get({ colors, base, baseMm: req.baseThickness + extra * step, settings, level });
      tables.set(extra, t);
    }
    return t;
  };

  const nearest = (lab: LAB, cast = hueCast(lab)) => {
    const heights = backlit
      ? Array.from({ length: extraMax + 1 }, (_, i) => i)
      : [Math.round((extraMax * lab.l) / 100)];
    let best = { id: 0, score: Infinity, extra: 0 };
    for (const extra of heights) {
      const hit = nearestStack(tableAt(extra), lab, undefined, cast);
      if (hit.score < best.score) best = { ...hit, extra };
    }
    return best;
  };
  const recipe = ({ id: binId, lab }: BinWork, { id, extra }: { id: number; extra: number }): BatchBinRecipe => {
    const layers = tableAt(extra).layersOf(id);
    const predicted = composite(layers, filaments, settings);
    return {
      binId,
      layers,
      predicted,
      deltaE: deltaE2000(rgbToLab(predicted), lab),
      totalHeight: layers.reduce((sum, l) => sum + l.thickness, 0),
    };
  };

  let cost = 0;
  const own = bins.map((bin) => {
    const best = nearest(bin.lab);
    cost += bin.weight * best.score;
    return recipe(bin, best);
  });
  const recipes = own.map((r, i) => {
    const bin = bins[i];
    const at = bin.host ? bins.findIndex((b) => b.id === bin.host) : -1;
    if (at < 0) return r;
    const black = rgbToLab(r.predicted);
    const chroma = Math.hypot(black.a, black.b);
    // a close match may still be blue
    if (r.deltaE < GOOD_MATCH && (black.b > 0 || chroma < 8)) return r;
    // same lightness, hue of the leaves
    const host = bins[at].lab;
    if (bin.lab.l >= host.l) return r;
    const { a, b } = host;
    const tint = SHADE_CHROMA / Math.max(1, Math.hypot(a, b));
    const shade = recipe(bin, nearest({ l: bin.lab.l, a: a * tint, b: b * tint }));
    const [dark, leaves] = [shade, own[at]].map((x) => rgbToLab(x.predicted));
    if (chroma < 6 && black.l <= dark.l) return r;
    const limit = leaves.l - Math.min(SHADOW_CONTRAST, (host.l - bin.lab.l) / 2);
    if (dark.l <= limit && sameHue(dark, host)) return shade;

    // If the darkest green is already in use, look for a darker neutral stack.
    const gray = { l: bin.lab.l, a: 0, b: 0 };
    const cast = hueCast(gray);
    const neutral = recipe(bin, nearest(gray, (l, a, b) => cast(l, a, b) + 2 * Math.max(0, l - limit)));
    const gain = dark.l - rgbToLab(neutral.predicted).l;
    const keepTint = gain <= 0 || shade.deltaE + Math.min(2, gain / 5) < neutral.deltaE;
    if (dark.b >= 0 && dark.l <= leaves.l && keepTint) return shade;
    return neutral;
  });
  return { recipes, cost };
}

export function reweightBatch(
  batch: BatchSolveResult,
  bins: { id: string; weight: number }[],
): BatchSolveResult | null {
  if (batch.recipes.length !== bins.length) return null;
  if (batch.recipes.some((r, i) => r.binId !== bins[i].id)) return null;
  const meanDeltaE = weightedMean(
    batch.recipes.map((r) => r.deltaE),
    bins.map((b) => Math.max(b.weight, 0)),
  );
  return { ...batch, meanDeltaE };
}

function weightedMean(values: number[], weights: number[]): number {
  let sum = 0;
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    sum += weights[i] * values[i];
    total += weights[i];
  }
  return total > 0 ? sum / total : 0;
}

function rankPalettes(
  req: BatchSolveRequest,
  bins: BinWork[],
  base: Filament | null,
  candidates: Filament[],
  level: boolean,
  onProgress: (fraction: number) => void,
): Filament[][] {
  const fixed = base ? [base] : [];
  const pool = candidates.filter((f) => f !== base).sort(idOrder);
  const size = Math.min(AMS_SLOTS - fixed.length, pool.length);
  const settings = withLitWhite({
    base,
    baseMm: req.baseThickness,
    level,
    settings: {
      ...req.settings,
      colorLayers: Math.min(RANK_LAYERS, req.settings.colorLayers ?? DEFAULT_COLOR_LAYERS),
    },
  });

  const top: { cost: number; pick: number[] }[] = [];
  const seen = new Map<string, number>();
  const costOf = (pick: number[]): number => {
    const key = [...pick].sort((a, b) => a - b).join();
    const known = seen.get(key);
    if (known !== undefined) return known;
    const table = buildStackTable({
      colors: [...fixed, ...pick.map((i) => pool[i])],
      base,
      baseMm: req.baseThickness,
      settings,
      level,
    });
    const cost = bins.reduce((sum, b) => sum + b.weight * nearestStack(table, b.lab, RANK_SHORTLIST).score, 0);
    seen.set(key, cost);
    if (pick.length === size) {
      top.push({ cost, pick: [...pick] });
      top.sort((a, b) => a.cost - b.cost);
      top.length = Math.min(top.length, FINALISTS);
    }
    return cost;
  };

  const total = choose(pool.length, size);
  if (total <= MAX_PALETTES) {
    let at = 0;
    forEachCombo(pool.length, size, (pick) => {
      costOf(pick);
      if (++at % 16 === 0) onProgress(at / total);
    });
  } else {
    swapSearch(pool.length, size, costOf, onProgress);
  }
  return top.map((t) => [...fixed, ...t.pick.map((i) => pool[i])]);
}

function swapSearch(
  n: number,
  size: number,
  costOf: (pick: number[]) => number,
  onProgress: (fraction: number) => void,
): void {
  const all = Array.from({ length: n }, (_, i) => i);
  let pick: number[] = [];
  let cost = Infinity;
  const bestOf = (options: number[][]) => {
    for (const o of options) {
      const c = costOf(o);
      if (c < cost) {
        cost = c;
        pick = o;
      }
    }
  };
  for (let k = 0; k < size; k++) {
    cost = Infinity;
    const from = pick;
    bestOf(all.filter((i) => !from.includes(i)).map((i) => [...from, i]));
    onProgress((k + 1) / (size + 3));
  }
  for (let pass = 0; pass < 8; pass++) {
    const from = pick;
    const free = all.filter((i) => !from.includes(i));
    bestOf(from.flatMap((_, slot) => free.map((i) => from.map((old, s) => (s === slot ? i : old)))));
    onProgress(Math.min(1, (size + 1 + pass) / (size + 3)));
    if (pick === from) return;
  }
}

function forEachCombo(n: number, k: number, fn: (idx: number[]) => void): void {
  const idx = Array.from({ length: k }, (_, i) => i);
  for (;;) {
    fn(idx);
    let i = k - 1;
    while (i >= 0 && idx[i] === n - k + i) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

function choose(n: number, k: number): number {
  let c = 1;
  for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1);
  return c;
}

function padSlots(ids: (string | null)[]): (string | null)[] {
  return Array.from({ length: AMS_SLOTS }, (_, i) => ids[i] ?? null);
}
