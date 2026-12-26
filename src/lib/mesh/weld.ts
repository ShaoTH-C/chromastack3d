export interface IndexedMesh {
  vertices: Float32Array;
  indices: Uint32Array;
  openEdges: number;
}

export function weld(positions: Float32Array): IndexedMesh {
  const count = positions.length / 3;
  const bits = new Int32Array(positions.buffer, positions.byteOffset, positions.length);
  let cap = 16;
  while (cap < count * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const first = new Uint32Array(count);
  const indices = new Uint32Array(count);
  let unique = 0;
  for (let i = 0; i < count; i++) {
    // -0 and +0 are the same vertex
    const a = bits[i * 3] === -2147483648 ? 0 : bits[i * 3];
    const b = bits[i * 3 + 1] === -2147483648 ? 0 : bits[i * 3 + 1];
    const c = bits[i * 3 + 2] === -2147483648 ? 0 : bits[i * 3 + 2];
    let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (cap - 1);
    for (;;) {
      const v = table[h];
      if (v < 0) {
        table[h] = unique;
        first[unique] = i;
        indices[i] = unique++;
        break;
      }
      const j = first[v];
      if (positions[j * 3] === positions[i * 3] && positions[j * 3 + 1] === positions[i * 3 + 1] && positions[j * 3 + 2] === positions[i * 3 + 2]) {
        indices[i] = v;
        break;
      }
      h = (h + 1) & (cap - 1);
    }
  }
  const vertices = new Float32Array(unique * 3);
  for (let v = 0; v < unique; v++) {
    const j = first[v] * 3;
    vertices[v * 3] = positions[j];
    vertices[v * 3 + 1] = positions[j + 1];
    vertices[v * 3 + 2] = positions[j + 2];
  }
  return { vertices, indices, openEdges: countOpenEdges(indices, unique) };
}

function countOpenEdges(indices: Uint32Array, vertexCount: number): number {
  const balance = new Map<number, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = indices[t + e];
      const b = indices[t + ((e + 1) % 3)];
      if (a === b) continue;
      const key = a < b ? a * vertexCount + b : b * vertexCount + a;
      balance.set(key, (balance.get(key) ?? 0) + (a < b ? 1 : -1));
    }
  }
  let open = 0;
  for (const v of balance.values()) if (v !== 0) open++;
  return open;
}
