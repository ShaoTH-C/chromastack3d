import { useEffect } from 'react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../components/Layout/Toast';
import { failText } from './useSolver';
import { binTargets, buildBatchRequest, solveKey } from '../lib/optimizer/batchRequest';
import { reweightBatch } from '../lib/optimizer/solveBatch';
import type { BatchSolveResult } from '../lib/image/contract';
import type { SolveRequest, SolveMessage } from '../workers/solver.worker';

interface Run {
  id: number;
  out: string | null;
  queued: boolean;
  solved: { key: string; batch: BatchSolveResult } | null;
}

const run: Run = { id: 0, out: null, queued: false, solved: null };
let worker: Worker | null = null;

export function adoptBatch(key: string, batch: BatchSolveResult): void {
  run.id++;
  run.out = null;
  run.queued = false;
  run.solved = { key, batch };
  useAppStore.getState().setBatch(batch);
}

export function solvedBatch(key: string): BatchSolveResult | null {
  const { batch } = useAppStore.getState();
  return batch && run.solved?.key === key && run.solved.batch === batch ? batch : null;
}

export function syncBatch(): void {
  const s = useAppStore.getState();
  const { quantized } = s;
  const canSolve = !!quantized && s.amsSlots.some(Boolean);
  if (s.mode !== 'image' || !canSolve) {
    run.id++;
    run.out = null;
    run.queued = false;
    if (!canSolve) {
      run.solved = null;
      if (s.batch || s.batchSolving || s.batchFailed) s.setBatch(null);
    } else if (s.batchSolving) s.setBatchSolving(false);
    return;
  }
  const { bins } = quantized;
  const key = solveKey(s, bins);

  if (run.solved?.key === key && s.batch === run.solved.batch) {
    const batch = reweightBatch(s.batch, bins);
    if (batch) {
      const same = Math.abs(batch.meanDeltaE - s.batch.meanDeltaE) < 1e-9;
      adoptBatch(key, same ? s.batch : batch);
      return;
    }
  }

  if (!s.batchSolving || s.batchFailed) useAppStore.setState({ batchSolving: true, batchFailed: false });
  if (run.out !== null) {
    run.queued = true;
    return;
  }
  const solver = worker ?? spawn();
  run.id++;
  run.out = key;
  solver.postMessage({
    type: 'solveBatch',
    id: run.id,
    request: buildBatchRequest(s, binTargets(bins)),
  } satisfies SolveRequest);
}

export function solveBatchAgain(): void {
  run.solved = null;
  syncBatch();
}

export function stopBatchSolver(): void {
  worker?.terminate();
  worker = null;
  run.id++;
  run.out = null;
  run.queued = false;
  run.solved = null;
}

export function useBatchSolver() {
  const mode = useAppStore((s) => s.mode);
  const quantized = useAppStore((s) => s.quantized);
  const amsSlots = useAppStore((s) => s.amsSlots);
  const baseFilamentId = useAppStore((s) => s.baseFilamentId);
  const baseThickness = useAppStore((s) => s.baseThickness);
  const filaments = useAppStore((s) => s.filaments);
  const settings = useAppStore((s) => s.settings);

  useEffect(() => stopBatchSolver, []);

  useEffect(syncBatch, [mode, quantized, amsSlots, baseFilamentId, baseThickness, filaments, settings]);
}

function spawn(): Worker {
  const w = new Worker(new URL('../workers/solver.worker.ts', import.meta.url), {
    type: 'module',
  });
  w.onmessage = (e: MessageEvent<SolveMessage>) => {
    const msg = e.data;
    if (msg.id !== run.id || run.out === null) return;
    if (msg.type === 'batchError') return fail(msg.message);
    if (msg.type !== 'batchResult') return;
    const key = run.out;
    const again = run.queued;
    run.out = null;
    run.queued = false;
    // bin ids repeat between pictures, only the key is safe
    const s = useAppStore.getState();
    const fresh = s.mode === 'image' && !!s.quantized && solveKey(s, s.quantized.bins) === key;
    if (fresh) adoptBatch(key, msg.result);
    if (!fresh || again) syncBatch();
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

function fail(detail?: string) {
  const again = run.queued;
  run.out = null;
  run.queued = false;
  run.solved = null;
  if (again) return syncBatch();
  const store = useAppStore.getState();
  useAppStore.setState({ batch: null, batchSolving: false, batchFailed: true });
  toast(failText(store.lang, 'solver.batchFailed', detail), { variant: 'error' });
}
