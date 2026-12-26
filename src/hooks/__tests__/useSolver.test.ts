import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { BUSY_DELAY_MS, buildSolveOptions, shownLayers, solveAgain, stopSolver, syncSwatch } from '../useSolver';
import { readySwatchLayers, useAppStore } from '../../store/useAppStore';
import { rgbToHex } from '../../lib/color/conversion';
import type { RecipeResult } from '../../lib/optimizer/solveRecipe';
import type { SolveMessage, SolveRequest } from '../../workers/solver.worker';

const defaults = () => useAppStore.getState();

describe('buildSolveOptions', () => {
  it('solves only in swatch mode', () => {
    expect(buildSolveOptions({ ...defaults(), mode: 'swatch' })).not.toBeNull();
    expect(buildSolveOptions({ ...defaults(), mode: 'image' })).toBeNull();
    expect(buildSolveOptions({ ...defaults(), mode: 'mesh' })).toBeNull();
  });

  it('offers every loaded spool as a color, the base spool included', () => {
    const opts = buildSolveOptions({
      ...defaults(),
      mode: 'swatch',
      amsSlots: ['bambu-white', 'bambu-cyan', null, 'bambu-yellow'],
      baseFilamentId: 'bambu-white',
    })!;
    expect(opts.colors.map((f) => f.id)).toEqual(['bambu-white', 'bambu-cyan', 'bambu-yellow']);
    expect(opts.base?.id).toBe('bambu-white');
  });

  it('keeps a base that is not in the AMS out of the colors', () => {
    const opts = buildSolveOptions({
      ...defaults(),
      mode: 'swatch',
      amsSlots: ['bambu-cyan', 'bambu-magenta', 'bambu-yellow', 'bambu-black'],
      baseFilamentId: 'bambu-white',
    })!;
    expect(opts.colors.map((f) => f.id)).toEqual(['bambu-cyan', 'bambu-magenta', 'bambu-yellow', 'bambu-black']);
    expect(opts.base?.id).toBe('bambu-white');
  });

  it('drops duplicate and unknown slot ids, and skips an empty AMS', () => {
    const opts = buildSolveOptions({
      ...defaults(),
      mode: 'swatch',
      amsSlots: ['bambu-cyan', 'bambu-cyan', 'gone', null],
      baseFilamentId: 'gone-too',
    })!;
    expect(opts.colors.map((f) => f.id)).toEqual(['bambu-cyan']);
    expect(opts.base).toBeNull();
    expect(buildSolveOptions({ ...defaults(), mode: 'swatch', amsSlots: [null, null, null, null] })).toBeNull();
  });
});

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

function recipe(deltaE: number): RecipeResult {
  const lab = { l: 50, a: 0, b: 0 };
  return {
    layers: [{ filamentId: 'bambu-white', thickness: 0.84 }],
    predicted: { r: 0.5, g: 0.5, b: 0.5 },
    predictedLab: lab,
    targetLab: lab,
    deltaE,
    totalHeight: 0.84,
  };
}

const answer = (at: number, result = recipe(1)) =>
  solver.onmessage({ data: { type: 'result', id: posts[at].id, result } });
const targetOf = (at: number) => {
  const msg = posts[at];
  return msg.type === 'solve' ? rgbToHex(msg.opts.target) : null;
};

describe('syncSwatch', () => {
  beforeEach(() => {
    posts.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('window', globalThis);
    useAppStore.getState().setMode('swatch');
  });

  afterEach(() => {
    stopSolver();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('posts at once and solves the same inputs only once', () => {
    syncSwatch();
    expect(posts).toHaveLength(1);
    const result = recipe(1);
    answer(0, result);
    expect(defaults().recipe).toBe(result);
    syncSwatch();
    expect(posts).toHaveLength(1);
  });

  it('shows the spinner only for a slow solve', () => {
    syncSwatch();
    expect(defaults().solving).toBe(false);
    vi.advanceTimersByTime(BUSY_DELAY_MS);
    expect(defaults().solving).toBe(true);
    answer(0);
    expect(defaults().solving).toBe(false);
  });

  it('keeps the previous preview but blocks saving and printing even before the spinner starts', () => {
    syncSwatch();
    const first = recipe(1);
    answer(0, first);
    expect(readySwatchLayers(defaults())).toBe(first.layers);
    defaults().setTargetHex('#ecc04a');
    expect(readySwatchLayers(defaults())).toBeNull();
    syncSwatch();
    expect(defaults().solving).toBe(false);
    expect(shownLayers(defaults())).toBe(first.layers);
    defaults().saveCurrentRecipe('old');
    vi.advanceTimersByTime(BUSY_DELAY_MS);
    expect(readySwatchLayers(defaults())).toBeNull();
    const next = { ...recipe(2), layers: [{ filamentId: 'bambu-yellow', thickness: 0.16 }] };
    answer(1, next);
    expect(readySwatchLayers(defaults())).toBe(next.layers);
    defaults().saveCurrentRecipe('new');
    expect(defaults().savedRecipes).toMatchObject([{ name: 'new', targetHex: '#ecc04a', layers: next.layers }]);
  });

  it('keeps a loaded or edited recipe usable during a solve and after failure', () => {
    const manual = [{ filamentId: 'bambu-white', thickness: 0.84 }, { filamentId: 'bambu-cyan', thickness: 0.16 }];
    defaults().setManualLayers(manual);
    defaults().saveCurrentRecipe('mine');
    defaults().setTargetHex('#000000');
    syncSwatch();
    answer(0);
    defaults().loadRecipe(defaults().savedRecipes[0].id);
    syncSwatch();
    expect(readySwatchLayers(defaults())).toEqual(manual);
    solver.onmessage({ data: { type: 'error', id: posts[1].id, message: 'boom' } });
    expect(readySwatchLayers(defaults())).toEqual(manual);
    defaults().setManualLayers(null);
    expect(readySwatchLayers(defaults())).toBeNull();
    solveAgain();
    expect(readySwatchLayers(defaults())).toBeNull();
    answer(2);
    expect(readySwatchLayers(defaults())).toBe(defaults().recipe?.layers);
  });

  it('checks calibration changes and ignores late answers after switching modes', () => {
    syncSwatch();
    answer(0);
    defaults().updateFilament('bambu-cyan', { km: { k: [1, 2, 3], s: [3, 4, 5] }, calibratedAt: 1 });
    expect(readySwatchLayers(defaults())).toBeNull();
    syncSwatch();
    defaults().setMode('image');
    syncSwatch();
    vi.advanceTimersByTime(BUSY_DELAY_MS);
    expect(defaults().solving).toBe(false);
    defaults().setMode('swatch');
    syncSwatch();
    answer(1);
    expect(readySwatchLayers(defaults())).toBeNull();
    answer(2);
    expect(readySwatchLayers(defaults())).toBe(defaults().recipe?.layers);
  });

  it('follows a drag: one solve out, then the newest color, nothing in between', () => {
    const { setTargetHex } = defaults();
    syncSwatch();
    for (const hex of ['#112233', '#445566', '#778899']) {
      setTargetHex(hex);
      syncSwatch();
    }
    expect(posts).toHaveLength(1);
    answer(0);
    expect(defaults().recipe).toBeNull();
    expect(posts).toHaveLength(2);
    expect(targetOf(1)).toBe('#778899');
    const result = recipe(2);
    answer(1, result);
    expect(defaults().recipe).toBe(result);
    expect(posts).toHaveLength(2);
  });

  it('stops the spinner when a drag ends where it began', () => {
    const { setTargetHex, targetHex } = defaults();
    syncSwatch();
    answer(0);
    setTargetHex('#112233');
    syncSwatch();
    vi.advanceTimersByTime(BUSY_DELAY_MS);
    expect(defaults().solving).toBe(true);
    setTargetHex(targetHex);
    syncSwatch();
    expect(readySwatchLayers(defaults())).toBe(defaults().recipe?.layers);
    answer(1);
    expect(defaults().solving).toBe(false);
    expect(posts).toHaveLength(2);
  });

  it('takes an answer whose inputs came back', () => {
    const { setTargetHex, targetHex } = defaults();
    syncSwatch();
    setTargetHex('#112233');
    syncSwatch();
    setTargetHex(targetHex);
    syncSwatch();
    const result = recipe(1);
    answer(0, result);
    expect(defaults().recipe).toBe(result);
    expect(posts).toHaveLength(1);
  });

  it('clears the recipe when the last spool is taken out', () => {
    syncSwatch();
    answer(0);
    useAppStore.setState({ amsSlots: [null, null, null, null] });
    syncSwatch();
    expect(defaults().recipe).toBeNull();
    expect(defaults().solving).toBe(false);
    expect(posts).toHaveLength(1);
  });

  it('flags a failed solve and solves again on request', () => {
    syncSwatch();
    solver.onmessage({ data: { type: 'error', id: posts[0].id, message: 'boom' } });
    expect(defaults().solveFailed).toBe(true);
    expect(defaults().solving).toBe(false);
    syncSwatch();
    expect(posts).toHaveLength(2);
    expect(defaults().solveFailed).toBe(false);
    solver.onmessage({ data: { type: 'error', id: posts[1].id, message: 'boom' } });
    solveAgain();
    expect(posts).toHaveLength(3);
    const result = recipe(1);
    answer(2, result);
    expect(defaults().recipe).toBe(result);
    expect(defaults().solveFailed).toBe(false);
  });
});
