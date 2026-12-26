import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeshPlan } from '../../lib/mesh/contract';
import { finishMesh, reorient } from '../../lib/mesh/loadModel';
import { solveMesh } from '../../lib/mesh/solveMesh';
import { boxSoup } from '../../lib/mesh/__tests__/solids';
import { SURFACES } from '../../store/defaults';
import { useAppStore } from '../../store/useAppStore';
import type { SolveMessage, SolveRequest } from '../../workers/solver.worker';
import { buildMeshRequest, meshColorSource, stopMeshSolve, syncMesh } from '../useMeshSolver';

const box = (x: number, y: number, z: number, name: string) =>
  finishMesh({ positions: boxSoup(x, y, z), uv: null, texture: null }, name, 'stl');

const cube = box(8, 8, 4, 'cube.stl');
const state = (patch = {}) => ({ ...useAppStore.getState(), mesh: cube, meshHeightMm: 4, ...patch });
const height = () => useAppStore.getState().meshHeightMm;

describe('buildMeshRequest', () => {
  it('needs a model and a spool', () => {
    expect(buildMeshRequest(state({ mesh: null }))).toBeNull();
    expect(buildMeshRequest(state({ amsSlots: [null, null, null, null] }))).toBeNull();
  });

  it('scales to the height asked for', () => {
    expect(buildMeshRequest(state({ meshHeightMm: 10 }))?.scale).toBeCloseTo(2.5);
  });

  it('keeps image-only settings out and prints on its own layer height', () => {
    const { settings } = useAppStore.getState();
    const s = state({
      meshLayerMm: 0.2,
      settings: { ...settings, viewingMode: 'transmissive', printFlipped: true, base: SURFACES.dark },
    });
    const solve = buildMeshRequest(s)!.solve;
    expect(solve.settings).toMatchObject({
      layerStep: 0.2,
      viewingMode: 'reflective',
      printFlipped: false,
      base: SURFACES.light,
    });
    expect(solve.baseThickness).toBeCloseTo(0.8);
  });

  it('fills the inside with the lightest spool when the base is not loaded', () => {
    const s = state({ amsSlots: ['bambu-black', 'bambu-yellow', 'bambu-cyan', null], baseFilamentId: 'bambu-white' });
    const flat = solveMesh(buildMeshRequest(s)!).bins[0].flat.layers;
    expect(flat[0].filamentId).toBe('bambu-yellow');
  });
});

describe('meshColorSource', () => {
  const image = { rgba: new Uint8ClampedArray(32).map((_, i) => i), width: 8, height: 1, name: 'p.png' };
  const wrapped = (patch = {}) => {
    const source = meshColorSource(state({ meshColorKind: 'image', meshImage: image, meshMapping: 'cylindrical', ...patch }));
    if (source.kind !== 'image') throw new Error('image source expected');
    return source.image;
  };

  it('turns the picture and hands out the same one until something changes', () => {
    const turned = wrapped({ meshImageTurn: 90 });
    expect(Array.from(turned.rgba.slice(8, 12))).toEqual([0, 1, 2, 3]);
    expect(wrapped({ meshImageTurn: 90 })).toBe(turned);
    expect(wrapped({ meshImageTurn: 90, meshMapping: 'spherical' })).toBe(turned);
    expect(wrapped({ meshImageTurn: 180 })).not.toBe(turned);
  });

  it('leaves the picture alone at 0 and on the model UVs', () => {
    expect(wrapped({ meshImageTurn: 0 })).toBe(image);
    expect(wrapped({ meshImageTurn: 90, meshMapping: 'uv' })).toBe(image);
  });
});

describe('model height', () => {
  it('lets a relief keep its height and come back to it', () => {
    const { setMesh, setMeshHeightMm } = useAppStore.getState();
    setMesh(box(100, 100, 2, 'relief.stl'));
    expect(height()).toBe(2);
    setMeshHeightMm(3.26);
    expect(height()).toBe(3.3);
    setMeshHeightMm(1);
    expect(height()).toBe(2);
    // the P1S plate takes 2.33 times its footprint
    setMeshHeightMm(9);
    expect(height()).toBeCloseTo(4.6);
  });

  it('keeps the scale when the model is tipped over', () => {
    const { setMesh, setMeshHeightMm } = useAppStore.getState();
    const post = box(10, 20, 40, 'post.stl');
    setMesh(post);
    expect(height()).toBe(40);
    setMeshHeightMm(20);
    const lying = reorient(post, 'x');
    setMesh(lying);
    expect(height()).toBe(10);
    setMesh(reorient(lying, 'y'));
    expect(height()).toBe(5);
  });

  it('goes under 5 mm after a turn and stops there', () => {
    const { setMesh, setMeshHeightMm } = useAppStore.getState();
    const post = box(10, 20, 40, 'post.stl');
    setMesh(post);
    setMeshHeightMm(8);
    setMesh(reorient(post, 'y'));
    expect(height()).toBe(2);
    setMeshHeightMm(1);
    expect(height()).toBe(2);
    setMeshHeightMm(30);
    setMeshHeightMm(1);
    expect(height()).toBe(5);
  });
});

interface Post {
  from: FakeWorker;
  msg: SolveRequest;
}

const posts: Post[] = [];

class FakeWorker {
  onmessage: (e: { data: SolveMessage }) => void = () => {};
  dead = false;
  postMessage(msg: SolveRequest) {
    posts.push({ from: this, msg });
  }
  terminate() {
    this.dead = true;
  }
}

const plan = { bins: [], flatZ: [] } as unknown as MeshPlan;
const answer = (p: Post) => p.from.onmessage({ data: { type: 'meshResult', id: p.msg.id, result: plan } });
const planned = (p: Post) => (p.msg.type === 'solveMesh' ? p.msg.request.positions : null);

describe('syncMesh', () => {
  beforeEach(() => {
    posts.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    useAppStore.setState({ mode: 'mesh' });
    useAppStore.getState().setMesh(cube);
  });

  afterEach(() => {
    stopMeshSolve();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('plans once and keeps the result', () => {
    syncMesh();
    expect(posts).toHaveLength(1);
    expect(planned(posts[0])).toBe(cube.positions);
    answer(posts[0]);
    expect(useAppStore.getState().meshPlan).toBe(plan);
    syncMesh();
    expect(posts).toHaveLength(1);
  });

  it('stops the running plan the moment another model comes in', () => {
    syncMesh();
    const old = posts[0];
    const other = box(6, 6, 6, 'other.stl');
    useAppStore.getState().setMesh(other);
    expect(old.from.dead).toBe(true);
    answer(old);
    expect(useAppStore.getState().meshPlan).toBeNull();
    syncMesh();
    expect(posts).toHaveLength(2);
    expect(posts[1].from).not.toBe(old.from);
    expect(planned(posts[1])).toBe(other.positions);
  });

  it('drops the plan of a model that was tipped over meanwhile', () => {
    syncMesh();
    useAppStore.getState().setMesh(reorient(cube, 'x'));
    answer(posts[0]);
    expect(useAppStore.getState().meshPlan).toBeNull();
  });

  it('plans again when the picture is turned', () => {
    const image = { rgba: new Uint8ClampedArray(32), width: 8, height: 1, name: 'p.png' };
    useAppStore.getState().setMeshImage(image);
    syncMesh();
    answer(posts[0]);
    syncMesh();
    expect(posts).toHaveLength(1);
    useAppStore.getState().setMeshImageTurn(90);
    syncMesh();
    expect(posts).toHaveLength(2);
  });
});
