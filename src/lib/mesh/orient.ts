import type { RawModel } from './loadModel';
import { weld } from './weld';

export function signedVolume(p: Float32Array, from = 0, to = p.length): number {
  let v = 0;
  for (let t = from; t < to; t += 9) {
    v +=
      p[t] * (p[t + 4] * p[t + 8] - p[t + 5] * p[t + 7]) -
      p[t + 1] * (p[t + 3] * p[t + 8] - p[t + 5] * p[t + 6]) +
      p[t + 2] * (p[t + 3] * p[t + 7] - p[t + 4] * p[t + 6]);
  }
  return v / 6;
}

export function flipTriangle(positions: Float32Array, uv: Float32Array | null, t: number): void {
  for (let k = 0; k < 3; k++) {
    const a = positions[t * 9 + 3 + k];
    positions[t * 9 + 3 + k] = positions[t * 9 + 6 + k];
    positions[t * 9 + 6 + k] = a;
  }
  if (!uv) return;
  for (let k = 0; k < 2; k++) {
    const a = uv[t * 6 + 2 + k];
    uv[t * 6 + 2 + k] = uv[t * 6 + 4 + k];
    uv[t * 6 + 4 + k] = a;
  }
}

export function orientShells(raw: RawModel): number {
  const { positions, uv } = raw;
  const tris = positions.length / 9;
  const { indices, vertices } = weld(positions);
  const parent = new Uint32Array(vertices.length / 3);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let t = 0; t < tris; t++) {
    const a = find(indices[t * 3]);
    parent[find(indices[t * 3 + 1])] = a;
    parent[find(indices[t * 3 + 2])] = a;
  }
  const volume = new Float64Array(parent.length);
  for (let t = 0; t < tris; t++) volume[find(indices[t * 3])] += signedVolume(positions, t * 9, t * 9 + 9);
  let turned = 0;
  for (let t = 0; t < tris; t++) {
    if (volume[find(indices[t * 3])] >= 0) continue;
    flipTriangle(positions, uv, t);
    turned++;
  }
  return turned;
}
