import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adoptBatch, solveBatchAgain, solvedBatch, stopBatchSolver, syncBatch } from '../useBatchSolver';
import { solveKey } from '../../lib/optimizer/batchRequest';
import { useAppStore } from '../../store/useAppStore';
import type { BatchSolveResult, QuantizedImage } from '../../lib/image/contract';
import type { SolveMessage, SolveRequest } from '../../workers/solver.worker';

const posts: SolveRequest[] = [];
let solver: FakeWorker;

class FakeWorker {
  onmessage: (e: { data: SolveMessage }) => void = () => {};
  constructor() {
    solver = this;
  }
  postMessage(msg: SolveRequest) {
    posts.push(msg);
  }
  terminate() {}
}

const AMS = ['white', 'cyan', 'magenta', null];
const PICKED = ['white', 'cyan', 'black', null];

function image(weights = [0.6, 0.4], hexes = ['#ff0000', '#0000ff']): QuantizedImage {
  return {
    width: 2,
    height: 1,
    pixelToBin: Uint16Array.from([0, 1]),
    originalRgba: new Uint8ClampedArray(8),
    bins: [
      { id: 'bin_0', color: { r: 1, g: 0, b: 0 }, hex: hexes[0], weight: weights[0], pixelCount: 1 },
      { id: 'bin_1', color: { r: 0, g: 0, b: 1 }, hex: hexes[1], weight: weights[1], pixelCount: 1 },
    ],
  };
}

// 2.8 with the 0.6 / 0.4 weights above
function solved(amsSlots: (string | null)[]): BatchSolveResult {
  const recipe = (binId: string, deltaE: number) => ({
    binId,
    layers: [],
    predicted: { r: 0, g: 0, b: 0 },
    deltaE,
    totalHeight: 0,
  });
  return {
    amsSlots,
    recipes: [recipe('bin_0', 2), recipe('bin_1', 4)],
    meanDeltaE: 2.8,
    maxDeltaE: 4,
    durationMs: 1,
  };
}

const state = () => useAppStore.getState();
const currentKey = () => solveKey(state(), state().quantized!.bins);
const answer = (at: number, result = solved(AMS)) =>
  solver.onmessage({ data: { type: 'batchResult', id: posts[at].id, result } });

beforeEach(() => {
  posts.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('window', globalThis);
  useAppStore.setState({
    mode: 'image',
    quantized: image(),
    amsSlots: AMS,
    batch: null,
    batchSolving: false,
  });
});

afterEach(() => {
  stopBatchSolver();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('syncBatch', () => {
  it('solves once and keeps the result', () => {
    syncBatch();
    expect(posts).toHaveLength(1);
    expect(state().batchSolving).toBe(true);
    const result = solved(AMS);
    answer(0, result);
    expect(state().batch).toBe(result);
    expect(state().batchSolving).toBe(false);
    expect(solvedBatch(currentKey())).toBe(result);
    syncBatch();
    expect(posts).toHaveLength(1);
    expect(state().batch).toBe(result);
    expect(state().batchSolving).toBe(false);
  });

  it('only updates the mean when a re-grid moved the weights', () => {
    adoptBatch(currentKey(), solved(AMS));
    useAppStore.setState({ quantized: image([0.25, 0.75]) });
    syncBatch();
    expect(posts).toHaveLength(0);
    expect(state().batch!.meanDeltaE).toBeCloseTo(3.5);
  });

  it('waits for the answer, then solves only the newest inputs', () => {
    syncBatch();
    for (const baseThickness of [0.92, 1, 1.08]) {
      useAppStore.setState({ baseThickness });
      syncBatch();
    }
    expect(posts).toHaveLength(1);
    answer(0);
    expect(state().batch).toBeNull();
    expect(state().batchSolving).toBe(true);
    expect(posts).toHaveLength(2);
    const last = posts[1];
    expect(last.type === 'solveBatch' && last.request.baseThickness).toBe(1.08);
    const result = solved(AMS);
    answer(1, result);
    expect(state().batch).toBe(result);
    expect(state().batchSolving).toBe(false);
    expect(posts).toHaveLength(2);
  });

  it('never puts the recipes of one picture on another', () => {
    syncBatch();
    useAppStore.setState({ quantized: image([0.5, 0.5], ['#00ff00', '#ffff00']) });
    answer(0);
    expect(state().batch).toBeNull();
    expect(posts).toHaveLength(2);
    const result = solved(AMS);
    answer(1, result);
    expect(state().batch).toBe(result);
  });

  it('stops waiting when there is nothing left to solve', () => {
    syncBatch();
    expect(state().batchSolving).toBe(true);
    useAppStore.setState({ amsSlots: [null, null, null, null] });
    syncBatch();
    expect(state().batchSolving).toBe(false);
    answer(0);
    expect(state().batch).toBeNull();
    expect(posts).toHaveLength(1);
  });

  it('drops the finished picture recipe when the last spool is removed, even away from the image', () => {
    syncBatch();
    answer(0);
    state().setMode('swatch');
    syncBatch();
    expect(state().batch).not.toBeNull();
    useAppStore.setState({ amsSlots: [null, null, null, null] });
    syncBatch();
    expect(state().batch).toBeNull();
    state().setMode('image');
    syncBatch();
    state().saveCurrentRecipe('empty');
    expect(state().savedRecipes).toHaveLength(0);
    state().setSlot(0, 'white');
    syncBatch();
    expect(posts).toHaveLength(2);
  });
});

describe('a failed solve', () => {
  const fails = (at: number) => solver.onmessage({ data: { type: 'batchError', id: posts[at].id, message: 'boom' } });

  it('keeps an old preview only while solving and never saves it as the new result', () => {
    syncBatch();
    answer(0);
    state().setBaseThickness(1.08);
    syncBatch();
    expect(state().batch).not.toBeNull();
    state().saveCurrentRecipe('pending');
    fails(1);
    expect(state().batch).toBeNull();
    expect(state().batchFailed).toBe(true);
    state().saveCurrentRecipe('failed');
    expect(state().savedRecipes).toHaveLength(0);
  });

  it('is flagged, and solved again on request', () => {
    syncBatch();
    fails(0);
    expect(state().batchFailed).toBe(true);
    expect(state().batchSolving).toBe(false);
    solveBatchAgain();
    expect(posts).toHaveLength(2);
    expect(state().batchFailed).toBe(false);
    expect(state().batchSolving).toBe(true);
    const result = solved(AMS);
    answer(1, result);
    expect(state().batch).toBe(result);
  });

  it('gives newer inputs their own try first', () => {
    syncBatch();
    useAppStore.setState({ baseThickness: 1 });
    syncBatch();
    fails(0);
    expect(state().batchFailed).toBe(false);
    expect(posts).toHaveLength(2);
  });
});

describe('adoptBatch', () => {
  it('spares the solve after an auto-picked AMS is applied', () => {
    useAppStore.setState({ amsSlots: PICKED });
    const best = solved(PICKED);
    adoptBatch(currentKey(), best);
    syncBatch();
    expect(posts).toHaveLength(0);
    expect(state().batch).toBe(best);
  });

  it('does not cover other inputs', () => {
    adoptBatch(currentKey(), solved(AMS));
    useAppStore.setState({ amsSlots: PICKED });
    syncBatch();
    expect(posts).toHaveLength(1);
    expect(solvedBatch(currentKey())).toBeNull();
  });

  it('drops a solve that is still under way', () => {
    syncBatch();
    const best = solved(AMS);
    adoptBatch(currentKey(), best);
    expect(state().batchSolving).toBe(false);
    answer(0);
    expect(state().batch).toBe(best);
  });
});
