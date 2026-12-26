import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import type { SolveMessage, SolveRequest } from '../solver.worker';
import { solveRecipe, type SolveOptions } from '../../lib/optimizer/solveRecipe';
import { solveBatch } from '../../lib/optimizer/solveBatch';
import { solveMesh, type MeshSolveRequest } from '../../lib/mesh/solveMesh';
import { boxSoup } from '../../lib/mesh/__tests__/solids';
import { solidTexture } from '../../lib/mesh/colorMap';
import { buildBatchRequest, type BatchSolveInputs } from '../../lib/optimizer/batchRequest';
import { composite, type Filament, type PrintSettings } from '../../lib/color/mixing';
import { rgbToLab, type RGB } from '../../lib/color/conversion';
import { deltaE2000 } from '../../lib/color/deltaE';
import type { BatchSolveRequest } from '../../lib/image/contract';
import { DEFAULT_FILAMENTS } from '../../lib/filaments/defaults';

const posted: SolveMessage[] = [];
const fakeSelf = {
  postMessage: vi.fn((m: SolveMessage) => {
    posted.push(m);
  }),
  onmessage: null as ((e: MessageEvent<SolveRequest>) => void) | null,
};

beforeAll(async () => {
  vi.stubGlobal('self', fakeSelf);
  await import('../solver.worker');
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function send(msg: SolveRequest): SolveMessage[] {
  posted.length = 0;
  fakeSelf.onmessage?.({ data: msg } as MessageEvent<SolveRequest>);
  return posted.slice();
}

const WHITE: RGB = { r: 1, g: 1, b: 1 };
const SKIN: RGB = { r: 0.85, g: 0.62, b: 0.5 };
const TEAL: RGB = { r: 0.15, g: 0.55, b: 0.55 };

const SETTINGS: PrintSettings = {
  base: WHITE,
  layerStep: 0.08,
  model: 'kubelkaMunk',
  viewingMode: 'reflective',
  illuminant: WHITE,
};

const INPUTS: BatchSolveInputs = {
  filaments: DEFAULT_FILAMENTS,
  amsSlots: ['bambu-white', 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'],
  baseFilamentId: 'bambu-white',
  baseThickness: 0.6,
  settings: SETTINGS,
};

const byId = new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f]));

const SOLVE_OPTS: SolveOptions = {
  target: SKIN,
  colors: ['bambu-white', 'bambu-cyan', 'bambu-magenta'].map((id) => byId.get(id)!),
  base: byId.get('bambu-white')!,
  baseThickness: 0.6,
  settings: SETTINGS,
};

function split(out: SolveMessage[]) {
  return { progress: out.slice(0, -1), last: out[out.length - 1] };
}

const CUBE: MeshSolveRequest = {
  positions: boxSoup(10, 10, 10),
  size: [10, 10, 10],
  scale: 1,
  uv: null,
  wrap: null,
  texture: solidTexture(TEAL),
  colors: 1,
  solve: INPUTS,
};

describe('solver.worker: results', () => {
  it('solve answers with the recipe', () => {
    expect(send({ type: 'solve', id: 11, opts: SOLVE_OPTS })).toEqual([
      { type: 'result', id: 11, result: solveRecipe(SOLVE_OPTS) },
    ]);
  });

  it('solveBatch answers with batchProgress, then batchResult', () => {
    const request = buildBatchRequest(INPUTS, [{ id: 'bin_0', target: SKIN, weight: 1 }]);
    const { progress, last } = split(send({ type: 'solveBatch', id: 12, request }));
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.every((m) => m.type === 'batchProgress' && m.id === 12)).toBe(true);
    expect(last.type).toBe('batchResult');
    expect(last.id).toBe(12);
    if (last.type === 'batchResult') expect(last.result.recipes).toHaveLength(1);
  });

  it('solveBatch with an unleveled look answers with the swatch recipe', () => {
    const request = buildBatchRequest({ ...INPUTS, amsSlots: ['bambu-white', 'bambu-cyan', 'bambu-magenta', null] }, [
      { id: 'target', target: SKIN, weight: 1 },
    ]);
    const { last } = split(send({ type: 'solveBatch', id: 14, request, look: { level: false } }));
    const single = solveRecipe(SOLVE_OPTS);
    expect(last.type).toBe('batchResult');
    if (last.type !== 'batchResult') return;
    expect(last.result.recipes[0].layers).toEqual(single.layers);
    expect(last.result.recipes[0].deltaE).toBe(single.deltaE);
  });

  it('solveMesh answers with meshResult, flat faces solved under the store physics', () => {
    const [msg] = send({ type: 'solveMesh', id: 13, request: CUBE });
    expect(msg).toMatchObject({ type: 'meshResult', id: 13 });
    if (msg.type !== 'meshResult') return;

    const { bins, print, watertight } = msg.result;
    expect(bins).toHaveLength(1);
    expect(print.layerHeight).toBe(0.08);
    expect(print.toolChanges).toBeGreaterThan(50);
    expect(watertight).toBe(true);
    const want = composite(bins[0].flat.layers, byId, SETTINGS);
    expect(Math.abs(bins[0].flat.predicted.r - want.r)).toBeLessThan(1e-9);
    expect(Math.abs(bins[0].flat.predicted.g - want.g)).toBeLessThan(1e-9);
    expect(Math.abs(bins[0].flat.predicted.b - want.b)).toBeLessThan(1e-9);
    const legacy = composite(bins[0].flat.layers, byId, { base: WHITE });
    expect(deltaE2000(rgbToLab(legacy), rgbToLab(want))).toBeGreaterThan(1);
  });
});

describe('solver.worker: errors', () => {
  const badSolve = { ...SOLVE_OPTS, colors: undefined as unknown as Filament[] };
  const badBatch = {
    ...buildBatchRequest(INPUTS, []),
    bins: undefined as unknown as BatchSolveRequest['bins'],
  };
  const badMesh: MeshSolveRequest = { ...CUBE, solve: { ...INPUTS, amsSlots: [null, null, null, null] } };

  it.each([
    {
      kind: 'solve',
      type: 'error',
      msg: { type: 'solve', id: 21, opts: badSolve } as SolveRequest,
      direct: () => solveRecipe(badSolve),
    },
    {
      kind: 'solveBatch',
      type: 'batchError',
      msg: { type: 'solveBatch', id: 21, request: badBatch } as SolveRequest,
      direct: () => solveBatch(badBatch),
    },
    {
      kind: 'solveMesh',
      type: 'meshError',
      msg: { type: 'solveMesh', id: 21, request: badMesh } as SolveRequest,
      direct: () => solveMesh(badMesh),
    },
  ])('a throwing $kind answers with $type and the thrown message', ({ type, msg, direct }) => {
    let thrown = '';
    try {
      direct();
    } catch (err) {
      thrown = (err as Error).message;
    }
    expect(thrown).not.toBe('');
    expect(send(msg)).toEqual([{ type, id: 21, message: thrown }]);
  });
});
