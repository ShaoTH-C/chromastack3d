import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { toast } from '../components/Layout/Toast';
import { hexToRgb } from '../lib/color/conversion';
import { resolveColorMap } from '../lib/mesh/colorMap';
import type { MeshColorSource, MeshTexture } from '../lib/mesh/contract';
import type { MeshSolveRequest } from '../lib/mesh/solveMesh';
import { pictureTurn, turnPicture } from '../lib/mesh/turnPicture';
import { baseOnGrid, SURFACES } from '../store/defaults';
import { useAppStore, type AppState } from '../store/useAppStore';
import type { SolveMessage, SolveRequest } from '../workers/solver.worker';
import { BUSY_DELAY_MS, failText } from './useSolver';

type ColorInputs = Pick<AppState, 'mesh' | 'meshColorKind' | 'meshSolidHex' | 'meshImage' | 'meshMapping' | 'meshImageTurn'>;

// the preview and the plan compare textures by identity
let turned: { from: MeshTexture; key: string; to: MeshTexture } | null = null;

function turnedPicture(image: MeshTexture, mapping: ColorInputs['meshMapping'], degrees: number): MeshTexture {
  const key = `${mapping === 'topDown'}:${pictureTurn(mapping, degrees)}`;
  let hit = turned;
  if (!hit || hit.from !== image || hit.key !== key) {
    hit = { from: image, key, to: turnPicture(image, mapping, degrees) };
    turned = hit;
  }
  return hit.to;
}

export function meshColorSource(s: ColorInputs): MeshColorSource {
  if (s.meshColorKind === 'own' && s.mesh?.texture) return { kind: 'own' };
  if (s.meshColorKind === 'image' && s.meshImage) {
    return { kind: 'image', mapping: s.meshMapping, image: turnedPicture(s.meshImage, s.meshMapping, s.meshImageTurn) };
  }
  return { kind: 'solid', color: hexToRgb(s.meshSolidHex) };
}

export function buildMeshRequest(s: AppState): MeshSolveRequest | null {
  const mesh = s.mesh;
  if (!mesh || !s.amsSlots.some(Boolean)) return null;
  const map = resolveColorMap(mesh, meshColorSource(s));
  const settings = {
    ...s.settings,
    base: SURFACES.light,
    layerStep: s.meshLayerMm,
    viewingMode: 'reflective' as const,
    reliefMm: 0,
    printFlipped: false,
    addWhiteTop: false,
  };
  return {
    positions: mesh.positions,
    size: mesh.size,
    scale: s.meshHeightMm / mesh.size[2],
    openEdges: mesh.openEdges,
    uv: map.uv,
    wrap: map.wrap,
    texture: map.texture,
    colors: s.meshColors,
    solve: {
      filaments: s.filaments,
      amsSlots: s.amsSlots,
      baseFilamentId: s.baseFilamentId,
      baseThickness: baseOnGrid(s.baseThickness, settings),
      settings,
    },
  };
}

const inputsOf = (s: AppState) => [
  s.mesh,
  s.meshColorKind,
  s.meshSolidHex,
  s.meshImage,
  s.meshMapping,
  s.meshImageTurn,
  s.meshHeightMm,
  s.meshColors,
  s.meshLayerMm,
  s.amsSlots,
  s.baseFilamentId,
  s.baseThickness,
  s.filaments,
  s.settings,
];

let worker: Worker | null = null;
let lastId = 0;
let running = false;
let solved: unknown[] | null = null;
let busy: ReturnType<typeof setTimeout> | undefined;

export function stopMeshSolve() {
  worker?.terminate();
  worker = null;
  running = false;
  clearTimeout(busy);
}

export function syncMesh() {
  const s = useAppStore.getState();
  if (s.mode !== 'mesh') return;
  const inputs = inputsOf(s);
  if (s.meshPlan && solved?.every((v, i) => v === inputs[i])) return;
  if (running) stopMeshSolve();
  const request = buildMeshRequest(s);
  if (!request) {
    s.setMeshPlan(null);
    return;
  }
  const solver = worker ?? spawn();
  solved = inputs;
  running = true;
  clearTimeout(busy);
  busy = setTimeout(() => useAppStore.getState().setMeshSolving(true), BUSY_DELAY_MS);
  if (s.meshFailed) useAppStore.setState({ meshFailed: false });
  const msg: SolveRequest = { type: 'solveMesh', id: ++lastId, request };
  solver.postMessage(msg);
}

export function solveMeshAgain(): void {
  solved = null;
  syncMesh();
}

function spawn(): Worker {
  const w = new Worker(new URL('../workers/solver.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<SolveMessage>) => {
    const msg = e.data;
    if (msg.id !== lastId) return;
    running = false;
    clearTimeout(busy);
    if (msg.type === 'meshResult') useAppStore.getState().setMeshPlan(msg.result);
    else if (msg.type === 'meshError') fail(msg.message);
  };
  w.onerror = (e) => {
    if (worker !== w) return;
    stopMeshSolve();
    fail(e.message);
  };
  worker = w;
  return w;
}

function fail(detail?: string) {
  solved = null;
  useAppStore.setState({ meshPlan: null, meshSolving: false, meshFailed: true });
  toast(failText(useAppStore.getState().lang, 'solver.meshFailed', detail), { variant: 'error' });
}

// at once, or the old plan lands on the new model
useAppStore.subscribe((s, prev) => {
  if (s.mesh === prev.mesh) return;
  if (running) stopMeshSolve();
  lastId++;
});

export function useMeshSolver(debounceMs = 250) {
  const mode = useAppStore((s) => s.mode);
  const inputs = useAppStore(useShallow(inputsOf));

  useEffect(() => stopMeshSolve, []);

  useEffect(() => {
    const timer = setTimeout(syncMesh, debounceMs);
    return () => clearTimeout(timer);
  }, [mode, inputs, debounceMs]);
}
