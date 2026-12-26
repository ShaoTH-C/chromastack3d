export interface Mesh {
  vertices: Float32Array;
  triangles: Uint32Array; // CCW seen from outside
}

export function makeCylinder(
  radius: number,
  zLow: number,
  zHigh: number,
  segments = 48,
): Mesh {
  const N = segments;
  const verts = new Float32Array((N * 2 + 2) * 3);
  const bottomCenter = N * 2;
  const topCenter = N * 2 + 1;
  for (let i = 0; i < N; i++) {
    const ang = (i / N) * Math.PI * 2;
    const x = Math.cos(ang) * radius;
    const y = Math.sin(ang) * radius;
    verts[i * 3 + 0] = x;
    verts[i * 3 + 1] = y;
    verts[i * 3 + 2] = zLow;
    verts[(N + i) * 3 + 0] = x;
    verts[(N + i) * 3 + 1] = y;
    verts[(N + i) * 3 + 2] = zHigh;
  }
  verts[bottomCenter * 3 + 0] = 0;
  verts[bottomCenter * 3 + 1] = 0;
  verts[bottomCenter * 3 + 2] = zLow;
  verts[topCenter * 3 + 0] = 0;
  verts[topCenter * 3 + 1] = 0;
  verts[topCenter * 3 + 2] = zHigh;

  const tris = new Uint32Array(N * 4 * 3);
  let t = 0;
  for (let i = 0; i < N; i++) {
    const i2 = (i + 1) % N;
    const b0 = i,
      b1 = i2,
      t0 = N + i,
      t1 = N + i2;
    tris[t++] = b0;
    tris[t++] = b1;
    tris[t++] = t1;
    tris[t++] = b0;
    tris[t++] = t1;
    tris[t++] = t0;
    tris[t++] = bottomCenter;
    tris[t++] = b1;
    tris[t++] = b0;
    tris[t++] = topCenter;
    tris[t++] = t0;
    tris[t++] = t1;
  }
  return { vertices: verts, triangles: tris };
}
