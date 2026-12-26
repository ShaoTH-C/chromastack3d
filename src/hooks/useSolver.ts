import { useEffect, useMemo } from 'react';
import { translate } from '../i18n';
import { toast } from '../components/Layout/Toast';
import { buildSolveOptions, useAppStore } from '../store/useAppStore';
import type { Layer, PrintSettings } from '../lib/color/mixing';
import { swatchSettings } from '../lib/optimizer/solveRecipe';
import { sameStack } from '../lib/stackEdit';
import type { SolveRequest, SolveMessage } from '../workers/solver.worker';

export { buildSolveOptions };

export const BUSY_DELAY_MS = 200;

interface Run {
  id: number;
  out: string | null;
  queued: boolean;
}

// One solve out at a time, then only the newest inputs
const run: Run = { id: 0, out: null, queued: false };
let worker: Worker | null = null;
let busy: ReturnType<typeof setTimeout> | undefined;

function settle() {
  clearTimeout(busy);
  run.out = null;
  run.queued = false;
}

export function syncSwatch(): void {
  const s = useAppStore.getState();
  if (s.mode !== 'swatch') {
    settle();
    if (s.solving) useAppStore.setState({ solving: false });
    return;
  }
  const opts = buildSolveOptions(s);
  if (!opts) {
    run.id++;
    settle();
    if (s.recipe || s.solving || s.solveFailed) {
      useAppStore.setState({ recipe: null, recipeKey: null, solving: false, solveFailed: false });
    }
    return;
  }
  if (run.out !== null) {
    run.queued = true;
    return;
  }
  const key = JSON.stringify(opts);
  if (key === s.recipeKey && s.recipe && !s.solveFailed) {
    if (s.solving) useAppStore.setState({ solving: false });
    return;
  }

  const solver = worker ?? spawn();
  run.id++;
  run.out = key;
  clearTimeout(busy);
  busy = setTimeout(() => useAppStore.setState({ solving: true }), BUSY_DELAY_MS);
  if (s.solveFailed) useAppStore.setState({ solveFailed: false });
  solver.postMessage({ type: 'solve', id: run.id, opts } satisfies SolveRequest);
}

export function solveAgain(): void {
  useAppStore.setState({ recipeKey: null });
  syncSwatch();
}

export function stopSolver(): void {
  worker?.terminate();
  worker = null;
  run.id++;
  settle();
}

export function useSolver() {
  const mode = useAppStore((s) => s.mode);
  const targetHex = useAppStore((s) => s.targetHex);
  const amsSlots = useAppStore((s) => s.amsSlots);
  const baseFilamentId = useAppStore((s) => s.baseFilamentId);
  const baseThickness = useAppStore((s) => s.baseThickness);
  const filamentMap = useAppStore((s) => s.filamentMap);
  const settings = useAppStore((s) => s.settings);

  useEffect(() => stopSolver, []);

  useEffect(syncSwatch, [mode, targetHex, amsSlots, baseFilamentId, baseThickness, filamentMap, settings]);
}

type Shown = Pick<ReturnType<typeof useAppStore.getState>, 'manualLayers' | 'recipe' | 'solveFailed'>;

const NONE: Layer[] = [];

// after a failed solve the recipe is for the old target
export const shownLayers = (s: Shown): Layer[] =>
  s.manualLayers ?? (s.solveFailed ? null : s.recipe?.layers) ?? NONE;

export const isEdited = (s: Shown): boolean =>
  s.manualLayers !== null && !(s.recipe !== null && sameStack(s.manualLayers, s.recipe.layers));

export function useSwatchSettings(): PrintSettings {
  const settings = useAppStore((s) => s.settings);
  const base = useAppStore((s) => (s.baseFilamentId && s.filamentMap.get(s.baseFilamentId)) || null);
  const baseThickness = useAppStore((s) => s.baseThickness);
  return useMemo(() => swatchSettings(base, baseThickness, settings), [base, baseThickness, settings]);
}

function spawn(): Worker {
  const w = new Worker(new URL('../workers/solver.worker.ts', import.meta.url), {
    type: 'module',
  });
  w.onmessage = (e: MessageEvent<SolveMessage>) => {
    const msg = e.data;
    if (msg.id !== run.id || run.out === null) return;
    if (msg.type === 'error') return fail(msg.message);
    if (msg.type !== 'result') return;
    const key = run.out;
    const again = run.queued;
    settle();
    const now = buildSolveOptions(useAppStore.getState());
    const fresh = now !== null && JSON.stringify(now) === key;
    if (fresh) useAppStore.getState().applyRecipe(msg.result);
    if (!fresh || again) syncSwatch();
  };
  w.onerror = (e) => {
    w.terminate();
    if (worker === w) worker = null;
    fail(e.message);
  };
  w.onmessageerror = () => fail();
  worker = w;
  return w;
}

// no message = the worker file didn't load
export function failText(lang: 'zh' | 'en', key: string, detail?: string): string {
  if (!detail) return `${translate(lang, key)}\n${translate(lang, 'error.chunk.body')}`;
  console.warn(`${key}:`, detail);
  return translate(lang, key);
}

function fail(detail?: string) {
  const again = run.queued;
  settle();
  if (again) return syncSwatch();
  useAppStore.setState({ recipeKey: null, solving: false, solveFailed: true });
  const lang = useAppStore.getState().lang;
  toast(failText(lang, 'solver.swatchFailed', detail), { variant: 'error' });
}
