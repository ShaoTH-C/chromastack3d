import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import {
  alignSlots,
  binTargets,
  buildBatchRequest,
  solveKey,
  type BatchSolveInputs,
} from '../lib/optimizer/batchRequest';
import type { BatchLook } from '../lib/optimizer/solveBatch';
import type { BatchSolveRequest, BatchSolveResult, PaletteBin } from '../lib/image/contract';
import type { SolveMessage, SolveRequest } from '../workers/solver.worker';
import { adoptBatch, solvedBatch } from './useBatchSolver';

export interface PickOutcome {
  current: BatchSolveResult | null;
  best: BatchSolveResult;
  bestKey: string;
}

export interface PalettePick {
  outcome: PickOutcome | null;
  fresh: boolean;
  error: string | null;
  pickFrom: string[];
}

interface Job {
  resolve: (r: BatchSolveResult) => void;
  reject: (e: Error) => void;
}

let worker: Worker | null = null;
let lastId = 0;
const waiting = new Map<number, Job>();

function ask(request: BatchSolveRequest, look?: BatchLook): Promise<BatchSolveResult> {
  const w = (worker ??= spawn());
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ type: 'solveBatch', id, request, look } satisfies SolveRequest);
  });
}

function spawn(): Worker {
  const w = new Worker(new URL('../workers/solver.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<SolveMessage>) => {
    const msg = e.data;
    const job = waiting.get(msg.id);
    if (!job || (msg.type !== 'batchResult' && msg.type !== 'batchError')) return;
    waiting.delete(msg.id);
    if (msg.type === 'batchResult') job.resolve(msg.result);
    else job.reject(new Error(msg.message));
  };
  w.onerror = (e) => {
    w.terminate();
    if (worker === w) worker = null;
    for (const job of waiting.values()) job.reject(new Error(e.message ?? ''));
    waiting.clear();
  };
  return w;
}

interface Asked {
  bins: PaletteBin[];
  inputs: BatchSolveInputs;
  pickFrom: string[];
  swatch: boolean;
}

interface Answer {
  asked: Asked | null;
  outcome: PickOutcome | null;
  error: string | null;
}

async function compare({ bins, inputs, pickFrom, swatch }: Asked): Promise<PickOutcome> {
  const targets = binTargets(bins);
  const look: BatchLook | undefined = swatch ? { level: false } : undefined;
  const known = swatch ? null : solvedBatch(solveKey(inputs, bins));
  const [current, best] = await Promise.all([
    inputs.amsSlots.some(Boolean) ? (known ?? ask(buildBatchRequest(inputs, targets), look)) : null,
    ask(buildBatchRequest(inputs, targets, pickFrom), look),
  ]);
  const amsSlots = alignSlots(best.amsSlots, inputs.amsSlots);
  return { current, best: { ...best, amsSlots }, bestKey: solveKey({ ...inputs, amsSlots }, bins) };
}

interface Queue {
  wanted: Asked | null;
  running: boolean;
  mounted: boolean;
}

async function pump(q: Queue, report: (a: Answer) => void): Promise<void> {
  q.running = true;
  while (q.mounted && q.wanted) {
    const asked = q.wanted;
    let answer: Answer;
    try {
      answer = { asked, outcome: await compare(asked), error: null };
    } catch (err) {
      answer = { asked, outcome: null, error: err instanceof Error ? err.message : '' };
    }
    if (q.wanted !== asked) continue;
    q.wanted = null;
    if (q.mounted) report(answer);
  }
  q.running = false;
}

export function usePalettePick(bins: PaletteBin[], debounceMs = 0): PalettePick {
  const inputs = useAppStore(
    useShallow((s) => ({
      filaments: s.filaments,
      amsSlots: s.amsSlots,
      baseFilamentId: s.baseFilamentId,
      baseThickness: s.baseThickness,
      settings: s.settings,
    })),
  );
  const swatch = useAppStore((s) => s.mode === 'swatch');
  const missing = useAppStore((s) => s.missingFilaments);
  const pickFrom = useMemo(
    () =>
      inputs.filaments
        .map((f) => f.id)
        .filter((id) => id === inputs.baseFilamentId || !missing.includes(id)),
    [inputs.filaments, inputs.baseFilamentId, missing],
  );
  const asked = useMemo<Asked>(() => ({ bins, inputs, pickFrom, swatch }), [bins, inputs, pickFrom, swatch]);
  const [last, setLast] = useState<Answer>({ asked: null, outcome: null, error: null });
  const queue = useRef<Queue>({ wanted: null, running: false, mounted: false });

  useEffect(() => {
    const q = queue.current;
    q.mounted = true;
    return () => {
      q.mounted = false;
      q.wanted = null;
    };
  }, []);

  useEffect(() => {
    const q = queue.current;
    if (asked.pickFrom.length < 2) {
      q.wanted = null;
      return;
    }
    const timer = setTimeout(() => {
      q.wanted = asked;
      if (!q.running) void pump(q, setLast);
    }, debounceMs);
    return () => {
      clearTimeout(timer);
      q.wanted = null;
    };
  }, [asked, debounceMs]);

  return { outcome: last.outcome, error: last.error, fresh: last.asked === asked, pickFrom };
}

export function applyPick({ best, bestKey }: PickOutcome, bins: PaletteBin[]): void {
  useAppStore.setState({ amsSlots: best.amsSlots, manualLayers: null });
  const s = useAppStore.getState();
  if (s.quantized?.bins === bins && solveKey(s, bins) === bestKey) adoptBatch(bestKey, best);
}
