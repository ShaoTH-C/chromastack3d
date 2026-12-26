// paint_color as TriangleSelector::serialize writes it in Bambu Studio and PrusaSlicer:
// hex digits read from the end, low two bits = split sides, high two = special side or state
// split() follows TriangleSelector::perform_split

import { MeshLoadError } from './loadModel';

export interface PaintedMesh {
  vertices: Float32Array;
  triangles: Uint32Array;
  // 0 = not painted, else the 1-based filament
  state: Uint16Array;
  source: Uint32Array;
}

interface Node {
  state: number;
  side: number;
  children: Node[] | null;
}

const MAX_DEPTH = 24;
const MAX_LEAVES = 3_000_000;

function readTree(code: string): Node | null {
  let at = code.length - 1;
  const nibble = () => {
    if (at < 0) return -1;
    const c = code.charCodeAt(at--);
    return c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
  };
  const node = (depth: number): Node | null => {
    const n = nibble();
    if (n < 0 || depth > MAX_DEPTH) return null;
    const sides = n & 3;
    if (sides === 0) {
      if ((n & 12) !== 12) return { state: n >> 2, side: 0, children: null };
      let next = nibble();
      let runs = 0;
      while (next === 15) {
        runs++;
        next = nibble();
      }
      return next < 0 ? null : { state: next + 15 * runs + 3, side: 0, children: null };
    }
    const side = n >> 2;
    if (side > 2 || (sides === 3 && side !== 0)) return null;
    const children = new Array<Node>(sides + 1);
    for (let i = sides; i >= 0; i--) {
      const child = node(depth + 1);
      if (!child) return null;
      children[i] = child;
    }
    const first = children[0];
    if (children.every((c) => !c.children && c.state === first.state)) return first;
    return { state: 0, side, children };
  };
  return node(0);
}

export function splitPainted(vertices: Float32Array, vertexCount: number, triangles: Uint32Array, triangleCount: number, paint: Map<number, string>): PaintedMesh {
  let verts = vertices;
  let count = vertexCount;
  const addVertex = (x: number, y: number, z: number) => {
    if (count * 3 + 3 > verts.length) {
      const next = new Float32Array(Math.max(verts.length * 2, 48));
      next.set(verts.subarray(0, count * 3));
      verts = next;
    }
    verts[count * 3] = x;
    verts[count * 3 + 1] = y;
    verts[count * 3 + 2] = z;
    return count++;
  };
  const mids = new Map<number, number>();
  const key = (a: number, b: number) => (a < b ? a * 0x4000000 + b : b * 0x4000000 + a);
  const mid = (a: number, b: number) => {
    const k = key(a, b);
    let m = mids.get(k);
    if (m === undefined) {
      m = addVertex((verts[a * 3] + verts[b * 3]) / 2, (verts[a * 3 + 1] + verts[b * 3 + 1]) / 2, (verts[a * 3 + 2] + verts[b * 3 + 2]) / 2);
      mids.set(k, m);
    }
    return m;
  };

  const leaves: number[] = [];
  const split = (a: number, b: number, c: number, node: Node, source: number) => {
    if (!node.children) {
      leaves.push(a, b, c, node.state, source);
      if (leaves.length > MAX_LEAVES * 5) throw new MeshLoadError('tooBig');
      return;
    }
    const t = [a, b, c];
    const v0 = t[node.side], v1 = t[(node.side + 1) % 3], v2 = t[(node.side + 2) % 3];
    const ch = node.children;
    if (ch.length === 2) {
      const m = mid(v2, v1);
      split(v0, v1, m, ch[0], source);
      split(m, v2, v0, ch[1], source);
    } else if (ch.length === 3) {
      const m01 = mid(v1, v0);
      const m20 = mid(v0, v2);
      split(v0, m01, m20, ch[0], source);
      split(m01, v1, m20, ch[1], source);
      split(v1, v2, m20, ch[2], source);
    } else {
      const m01 = mid(v1, v0);
      const m12 = mid(v2, v1);
      const m20 = mid(v0, v2);
      split(v0, m01, m20, ch[0], source);
      split(m01, v1, m12, ch[1], source);
      split(m12, v2, m20, ch[2], source);
      split(m01, m12, m20, ch[3], source);
    }
  };
  for (let t = 0; t < triangleCount; t++) {
    const a = triangles[t * 3], b = triangles[t * 3 + 1], c = triangles[t * 3 + 2];
    const code = paint.get(t);
    const tree = code ? readTree(code) : null;
    if (tree) split(a, b, c, tree, t);
    else leaves.push(a, b, c, 0, t);
  }

  const out: number[] = [];
  const ring: number[] = [];
  const walk = (a: number, b: number, depth: number) => {
    const m = depth < MAX_DEPTH ? mids.get(key(a, b)) : undefined;
    if (m === undefined) ring.push(a);
    else {
      walk(a, m, depth + 1);
      walk(m, b, depth + 1);
    }
  };
  for (let i = 0; i < leaves.length; i += 5) {
    const a = leaves[i], b = leaves[i + 1], c = leaves[i + 2];
    ring.length = 0;
    walk(a, b, 0);
    walk(b, c, 0);
    walk(c, a, 0);
    if (ring.length === 3) {
      out.push(a, b, c, leaves[i + 3], leaves[i + 4]);
      continue;
    }
    const centre = addVertex(
      (verts[a * 3] + verts[b * 3] + verts[c * 3]) / 3,
      (verts[a * 3 + 1] + verts[b * 3 + 1] + verts[c * 3 + 1]) / 3,
      (verts[a * 3 + 2] + verts[b * 3 + 2] + verts[c * 3 + 2]) / 3,
    );
    for (let k = 0; k < ring.length; k++) out.push(ring[k], ring[(k + 1) % ring.length], centre, leaves[i + 3], leaves[i + 4]);
    if (out.length > MAX_LEAVES * 5) throw new MeshLoadError('tooBig');
  }

  const n = out.length / 5;
  const result: PaintedMesh = { vertices: verts.subarray(0, count * 3), triangles: new Uint32Array(n * 3), state: new Uint16Array(n), source: new Uint32Array(n) };
  for (let i = 0; i < n; i++) {
    result.triangles[i * 3] = out[i * 5];
    result.triangles[i * 3 + 1] = out[i * 5 + 1];
    result.triangles[i * 3 + 2] = out[i * 5 + 2];
    result.state[i] = out[i * 5 + 3];
    result.source[i] = out[i * 5 + 4];
  }
  return result;
}
