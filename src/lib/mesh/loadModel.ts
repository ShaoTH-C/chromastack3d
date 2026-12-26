import { plateScale, type Printer } from '../export/bambuProject';
import type { MeshData, MeshFormat, MeshTexture } from './contract';

export interface RawModel {
  positions: Float32Array;
  uv: Float32Array | null;
  texture: MeshTexture | null;
  packed?: boolean;
}

export type MeshLoadCode =
  | 'format'
  | 'broken'
  | 'empty'
  | 'tooBig'
  | 'decoder'
  | 'compressed'
  | 'missing'
  | 'zip'
  | 'zipEmpty'
  | 'zipBig'
  | 'sliced'
  | 'cad';

export class MeshLoadError extends Error {
  constructor(public readonly code: MeshLoadCode, public readonly file?: string) {
    super(code);
  }
}

export const MAX_TRIANGLES = 1_000_000;
export const MIN_HEIGHT_MM = 5;
const METRES: MeshFormat[] = ['glb', 'gltf'];
const Y_UP: MeshFormat[] = ['glb', 'gltf', 'obj'];

const FORMATS: readonly string[] = ['glb', 'gltf', '3mf', 'obj', 'ply', 'stl'] satisfies MeshFormat[];

export function formatOf(name: string): MeshFormat | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return FORMATS.includes(ext) ? (ext as MeshFormat) : null;
}

function settle(positions: Float32Array): [number, number, number] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const v = positions[i];
    const a = i % 3;
    if (v < min[a]) min[a] = v;
    if (v > max[a]) max[a] = v;
  }
  const shift = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
  for (let i = 0; i < positions.length; i++) positions[i] -= shift[i % 3];
  return [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
}

function dropDegenerate(raw: RawModel): RawModel {
  const p = raw.positions;
  const tris = Math.floor(p.length / 9);
  const keep: number[] = [];
  for (let t = 0; t < tris; t++) {
    const o = t * 9;
    let finite = true;
    for (let i = 0; i < 9; i++) if (!Number.isFinite(p[o + i])) finite = false;
    const ux = p[o + 3] - p[o], uy = p[o + 4] - p[o + 1], uz = p[o + 5] - p[o + 2];
    const vx = p[o + 6] - p[o], vy = p[o + 7] - p[o + 1], vz = p[o + 8] - p[o + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (finite && cx * cx + cy * cy + cz * cz > 0) keep.push(t);
  }
  if (keep.length === tris) return raw;
  const positions = new Float32Array(keep.length * 9);
  const uv = raw.uv ? new Float32Array(keep.length * 6) : null;
  keep.forEach((t, i) => {
    positions.set(p.subarray(t * 9, t * 9 + 9), i * 9);
    if (uv && raw.uv) uv.set(raw.uv.subarray(t * 6, t * 6 + 6), i * 6);
  });
  return { positions, uv, texture: raw.texture, packed: raw.packed };
}

export type TurnAxis = 'x' | 'y';

// about X the top tips to the front (-Y), about Y to the right (+X)
function quarterTurn(positions: Float32Array, axis: TurnAxis) {
  for (let i = 0; i < positions.length; i += 3) {
    const z = positions[i + 2];
    if (axis === 'x') {
      positions[i + 2] = positions[i + 1];
      positions[i + 1] = -z;
    } else {
      positions[i + 2] = -positions[i];
      positions[i] = z;
    }
  }
}

export function finishMesh(input: RawModel, name: string, format: MeshFormat, unitMm = METRES.includes(format) ? 1000 : 1): MeshData {
  const raw = dropDegenerate(input);
  const triangleCount = raw.positions.length / 9;
  if (triangleCount === 0) throw new MeshLoadError('empty');
  if (triangleCount > MAX_TRIANGLES) throw new MeshLoadError('tooBig');
  if (Y_UP.includes(format)) quarterTurn(raw.positions, 'x');
  const size = settle(raw.positions);
  if (!(size[2] > 0) || !(Math.max(size[0], size[1]) > 0)) throw new MeshLoadError('empty');
  return {
    positions: raw.positions,
    uv: raw.uv,
    texture: raw.texture,
    size,
    unitMm,
    ...(raw.packed ? { packed: true } : {}),
    source: { name, format, triangleCount },
  };
}

export function reorient(mesh: MeshData, axis: TurnAxis): MeshData {
  const positions = mesh.positions.slice();
  quarterTurn(positions, axis);
  const size = settle(positions);
  if (!(size[2] > 0)) return mesh;
  return { ...mesh, positions, size };
}

export function defaultHeightMm(mesh: MeshData): number {
  const longest = Math.max(...mesh.size);
  const natural = longest * mesh.unitMm;
  const scale = natural >= 10 && natural <= 180 ? mesh.unitMm : 40 / longest;
  return Math.round(mesh.size[2] * scale * 10) / 10;
}

const ANY_PRINTER: Pick<Printer, 'bed' | 'corner' | 'height'> = { bed: [256, 256], height: 250 };
// three layers at 0.2
export const LOWEST_MM = 0.6;

export function minHeightMm(mesh: MeshData, current = Infinity): number {
  return Math.max(LOWEST_MM, Math.min(MIN_HEIGHT_MM, defaultHeightMm(mesh), current));
}

export function maxHeightMm(mesh: MeshData, printer: Printer | null): number {
  const p = printer ?? ANY_PRINTER;
  const fits = Math.floor(mesh.size[2] * plateScale(p, mesh.size[0], mesh.size[1]) * 10 + 1e-6) / 10;
  return Math.max(minHeightMm(mesh), Math.min(p.height, fits));
}
