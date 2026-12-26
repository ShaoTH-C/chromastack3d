import { strFromU8, unzipSync } from 'fflate';
import type { Layer } from '../../color/mixing';
import type { BatchBinRecipe, HeightMap } from '../../image/contract';

export interface Part3mf {
  id: number;
  name: string;
  label: string;
  extruder: number;
  vertices: number[];
  triangles: number[];
}

export interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
}

export function read3mf(bytes: Uint8Array) {
  const entries = unzipSync(bytes);
  const model = strFromU8(entries['3D/3dmodel.model']);
  const settings = strFromU8(entries['Metadata/model_settings.config']);
  const meta = new Map<number, { label: string; extruder: number }>();
  for (const m of settings.matchAll(
    /<part id="(\d+)" subtype="normal_part">\s*<metadata key="name" type="string" value="([^"]*)"\/>\s*<metadata key="extruder" type="string" value="(\d+)"\/>/g,
  )) {
    meta.set(Number(m[1]), { label: m[2], extruder: Number(m[3]) });
  }
  const parts: Part3mf[] = [];
  for (const m of model.matchAll(
    /<object id="(\d+)" type="model">\s*<metadata name="name" value="([^"]*)"\/>\s*<mesh>\s*<vertices>([\s\S]*?)<\/vertices>\s*<triangles>([\s\S]*?)<\/triangles>/g,
  )) {
    const id = Number(m[1]);
    const vertices = [...m[3].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].flatMap(
      (v) => [Number(v[1]), Number(v[2]), Number(v[3])],
    );
    const triangles = [...m[4].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].flatMap(
      (t) => [Number(t[1]), Number(t[2]), Number(t[3])],
    );
    parts.push({ id, name: m[2], ...meta.get(id)!, vertices, triangles });
  }
  return { entries, model, settings, parts };
}

export function cellBoxes(part: Part3mf, cell: number): Box[] {
  const v = part.vertices;
  const flat: { z: number; up: boolean; x: number[]; y: number[] }[] = [];
  let maxX = 0;
  let maxY = 0;
  for (let t = 0; t < part.triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => part.triangles[t + k] * 3);
    maxX = Math.max(maxX, v[a], v[b], v[c]);
    maxY = Math.max(maxY, v[a + 1], v[b + 1], v[c + 1]);
    if (v[a + 2] !== v[b + 2] || v[a + 2] !== v[c + 2]) continue;
    const cross = (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (v[b + 1] - v[a + 1]);
    flat.push({ z: v[a + 2], up: cross > 0, x: [v[a], v[b], v[c]], y: [v[a + 1], v[b + 1], v[c + 1]] });
  }
  const out: Box[] = [];
  for (let y0 = 0; y0 + cell / 2 < maxY; y0 += cell) {
    for (let x0 = 0; x0 + cell / 2 < maxX; x0 += cell) {
      // off the middle, where the diagonals of a square cross
      const px = x0 + cell * 0.37;
      const py = y0 + cell * 0.61;
      const hits = flat.filter(({ x, y }) => {
        const side = (i: number, j: number) => (x[j] - x[i]) * (py - y[i]) - (y[j] - y[i]) * (px - x[i]);
        const d = [side(0, 1), side(1, 2), side(2, 0)];
        return d.every((s) => s > 0) || d.every((s) => s < 0);
      });
      hits.sort((p, q) => p.z - q.z || Number(q.up) - Number(p.up));
      for (let k = 0; k < hits.length; k += 2) {
        if (hits[k].up || !hits[k + 1]?.up) throw new Error(`open shell over (${px}, ${py})`);
        out.push({ x0, x1: x0 + cell, y0, y1: y0 + cell, z0: hits[k].z, z1: hits[k + 1].z });
      }
    }
  }
  return out;
}

export function openEdges(triangles: ArrayLike<number>): number {
  const count = new Map<string, number>();
  for (let t = 0; t < triangles.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = triangles[t + k];
      const b = triangles[t + ((k + 1) % 3)];
      count.set(`${a}>${b}`, (count.get(`${a}>${b}`) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const [key, n] of count) {
    const [a, b] = key.split('>');
    if (n !== 1 || count.get(`${b}>${a}`) !== 1) open++;
  }
  return open;
}

export function signedVolume(vertices: ArrayLike<number>, triangles: ArrayLike<number>): number {
  let vol = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3;
    const [ax, ay, az] = [vertices[a], vertices[a + 1], vertices[a + 2]];
    const [bx, by, bz] = [vertices[b], vertices[b + 1], vertices[b + 2]];
    const [cx, cy, cz] = [vertices[c], vertices[c + 1], vertices[c + 2]];
    vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return vol / 6;
}

export interface StlTri {
  n: [number, number, number];
  v: [number, number, number][];
}

export function readStl(bytes: Uint8Array): StlTri[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = dv.getUint32(80, true);
  const out: StlTri[] = [];
  let off = 84;
  const f = () => {
    const x = dv.getFloat32(off, true);
    off += 4;
    return x;
  };
  for (let i = 0; i < count; i++) {
    const n: [number, number, number] = [f(), f(), f()];
    const v: [number, number, number][] = [[f(), f(), f()], [f(), f(), f()], [f(), f(), f()]];
    out.push({ n, v });
    off += 2;
  }
  return out;
}

export function stlVolume(tris: StlTri[]): number {
  return signedVolume(
    tris.flatMap((t) => t.v.flat()),
    tris.flatMap((_, i) => [i * 3, i * 3 + 1, i * 3 + 2]),
  );
}

export function maxZ(vertices: number[]): number {
  let m = -Infinity;
  for (let i = 2; i < vertices.length; i += 3) m = Math.max(m, vertices[i]);
  return m;
}

// Park-Miller
export function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

export function makeHeightMap(
  W: number,
  H: number,
  cells: number[],
  recipes: Layer[][],
  cellMm = 10,
  alphaMask?: number[],
  fine = 1,
): HeightMap {
  const binRecipes = new Map<string, BatchBinRecipe>();
  recipes.forEach((layers, i) => {
    binRecipes.set(`bin_${i}`, {
      binId: `bin_${i}`,
      layers,
      predicted: { r: (i * 37 % 256) / 255, g: (i * 91 % 256) / 255, b: (i * 53 % 256) / 255 },
      deltaE: 1,
      totalHeight: layers.reduce((s, l) => s + l.thickness, 0),
    });
  });
  const spread = (list: number[]) =>
    Array.from({ length: W * H * fine * fine }, (_, i) => {
      const x = Math.floor((i % (W * fine)) / fine);
      const y = Math.floor(i / (W * fine * fine));
      return list[y * W + x];
    });
  return {
    width: W * fine,
    height: H * fine,
    physicalWidth: W * cellMm,
    physicalHeight: H * cellMm,
    pixelToBin: Uint16Array.from(spread(cells)),
    binRecipes,
    alphaMask: alphaMask ? Uint8Array.from(spread(alphaMask)) : undefined,
  };
}
