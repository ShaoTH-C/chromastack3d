import { rgbToLab } from '../color/conversion';
import type { Printer } from '../export/bambuProject';
import { deltaE2000 } from '../color/deltaE';
import { filamentKM, solidColor } from '../color/km';
import type { Filament, Layer } from '../color/mixing';
import { buildBatchRequest, binTargets, type BatchSolveInputs } from '../optimizer/batchRequest';
import { solveBatch } from '../optimizer/solveBatch';
import type { Material } from '../slicer';
import type { MeshBin, MeshPlan, MeshTexture, UnwrapMode } from './contract';
import { quantizeTexture, usedTexels } from './colorMap';
import { flipTriangle, signedVolume } from './orient';
import { buildMesh3mf, meshPrintPlan, voxelize, type PrintableInput } from './printable';
import { arrangeCycles, pickWallMix, wallCandidates, wallColor } from './wallMix';
import { weld } from './weld';

export interface MeshSolveRequest {
  positions: Float32Array;
  size: [number, number, number];
  scale: number;
  openEdges?: number;
  uv: Float32Array | null;
  wrap: UnwrapMode | null;
  texture: MeshTexture;
  colors: number;
  solve: BatchSolveInputs;
}

const MAX_FLAT_LAYERS = 24;

function flatSlots(layers: Layer[], step: number, slotOf: Map<string, number>, base: number): number[] {
  const out: number[] = [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const n = Math.max(1, Math.round(layers[i].thickness / step));
    const slot = slotOf.get(layers[i].filamentId) ?? base;
    for (let j = 0; j < n && out.length < MAX_FLAT_LAYERS; j++) out.push(slot);
  }
  return out;
}

export function prepareMesh(
  req: MeshSolveRequest,
  onProgress?: (fraction: number) => void,
): { plan: Omit<MeshPlan, 'print' | 'watertight' | 'flatZ'>; printable: PrintableInput } {
  const step = req.solve.settings.layerStep;
  const byId = new Map(req.solve.filaments.map((f) => [f.id, f]));
  const active: { slot: number; filament: Filament }[] = [];
  const slotOf = new Map<string, number>();
  const slots = req.solve.amsSlots.slice(0, 8);
  slots.forEach((id, slot) => {
    const filament = id ? byId.get(id) : undefined;
    if (!filament || slotOf.has(filament.id)) return;
    slotOf.set(filament.id, slot);
    active.push({ slot, filament });
  });
  if (active.length === 0) throw new Error('no filament loaded');
  const kms = active.map((a) => filamentKM(a.filament));
  const lightness = active.map((a) => rgbToLab(a.filament.color).l);
  const chosen = active.findIndex((a) => a.filament.id === req.solve.baseFilamentId);
  const inner = chosen >= 0 ? chosen : lightness.indexOf(Math.max(...lightness));
  const base = active[inner].slot;
  const backing = solidColor(kms[inner]);
  const solve = { ...req.solve, baseFilamentId: active[inner].filament.id };

  const q = quantizeTexture(req.texture, req.colors, usedTexels(req.uv, req.texture.width, req.texture.height));
  onProgress?.(0.15);
  const candidates = wallCandidates(kms, backing);
  const mixes = q.bins.map((b) => pickWallMix(b.color, candidates));
  const cycles = arrangeCycles(mixes.map((m, i) => ({ counts: m.counts, weight: q.bins[i].weight })));
  onProgress?.(0.25);
  const batch = solveBatch(buildBatchRequest(solve, binTargets(q.bins)), (f) => onProgress?.(0.25 + 0.35 * f));
  const recipes = new Map(batch.recipes.map((r) => [r.binId, r]));

  const bins: MeshBin[] = q.bins.map((b, i) => {
    const r = recipes.get(b.id);
    const predicted = wallColor(kms, mixes[i].counts, backing);
    return {
      id: b.id,
      target: b.color,
      weight: b.weight,
      wall: {
        cycle: cycles[i].map((a) => active[a].slot),
        predicted,
        deltaE: deltaE2000(rgbToLab(b.color), rgbToLab(predicted)),
      },
      flat: {
        layers: r?.layers ?? [],
        predicted: r?.predicted ?? predicted,
        deltaE: r?.deltaE ?? 0,
      },
    };
  });

  const s = req.scale;
  const positions = new Float32Array(req.positions.length);
  for (let i = 0; i < positions.length; i++) positions[i] = req.positions[i] * s;
  let uv = req.uv;
  if (signedVolume(positions) < 0) {
    uv = uv && uv.slice();
    for (let t = 0; t < positions.length / 9; t++) flipTriangle(positions, uv, t);
  }
  const printable: PrintableInput = {
    positions,
    size: [req.size[0] * s, req.size[1] * s, req.size[2] * s],
    uv,
    wrap: req.wrap,
    texWidth: req.texture.width,
    texHeight: req.texture.height,
    texelToBin: q.texelToBin,
    bins: bins.map((b) => ({ wall: b.wall.cycle, flat: flatSlots(b.flat.layers, step, slotOf, base) })),
    base,
    layerStep: step,
    nozzle: req.solve.settings.nozzle,
  };
  const plan = {
    bins,
    texelToBin: q.texelToBin,
    texWidth: req.texture.width,
    texHeight: req.texture.height,
    slots,
  };
  return { plan, printable };
}

export function solveMesh(req: MeshSolveRequest): MeshPlan {
  const { plan, printable } = prepareMesh(req);
  const stats = voxelize(printable);
  const openEdges = req.openEdges ?? weld(printable.positions).openEdges;
  const rows = stats.layers * Math.ceil(printable.size[1] / stats.cellMm);
  return {
    ...plan,
    flatZ: stats.flatZ,
    print: meshPrintPlan(stats, plan.slots, printable.layerStep, printable.size[2], printable.nozzle),
    watertight: openEdges === 0 && stats.openRows < rows * 0.002,
  };
}

export interface MeshExportOptions {
  title: string;
  printer?: Printer | null;
  material?: Material;
  thumbnailPng?: Uint8Array;
}

export function exportMesh3mf(
  req: MeshSolveRequest,
  opts: MeshExportOptions,
  onProgress?: (fraction: number) => void,
): Uint8Array {
  const { plan, printable } = prepareMesh(req, (f) => onProgress?.(f * 0.3));
  const file = { ...opts, slots: plan.slots, filaments: req.solve.filaments };
  return buildMesh3mf(printable, file, (f) => onProgress?.(0.3 + 0.7 * f)).bytes;
}
