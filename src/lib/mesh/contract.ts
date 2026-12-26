import type { RGB } from '../color/conversion';
import type { Layer } from '../color/mixing';
import type { PrintPlan } from '../export/printPlan';

export type UnwrapMode = 'cylindrical' | 'spherical' | 'topDown';
export type MeshFormat = 'stl' | 'obj' | 'glb' | 'gltf' | '3mf' | 'ply';

// row 0 is t = 0
export interface MeshTexture {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface MeshData {
  positions: Float32Array;
  uv: Float32Array | null;
  texture: MeshTexture | null;
  size: [number, number, number];
  unitMm: number;
  packed?: boolean;
  openEdges?: number;
  source: { name: string; format: MeshFormat; triangleCount: number };
}

export interface MeshNotice {
  key: string;
  name?: string;
}

export type MeshColorSource =
  | { kind: 'own' }
  | { kind: 'solid'; color: RGB }
  | { kind: 'image'; mapping: UnwrapMode | 'uv'; image: MeshTexture };

export interface MeshBin {
  id: string;
  target: RGB;
  weight: number;
  wall: {
    cycle: number[];
    predicted: RGB;
    deltaE: number;
  };
  flat: {
    layers: Layer[];
    predicted: RGB;
    deltaE: number;
  };
}

export interface MeshPlan {
  bins: MeshBin[];
  texelToBin: Uint8Array;
  texWidth: number;
  texHeight: number;
  flatZ: number[];
  slots: (string | null)[];
  print: PrintPlan;
  watertight: boolean;
}
