import type { HeightMap } from '../image/contract';
import { flipShift, shapesOf, traceOutlines, type Outlines } from '../image/outlines';
import { binHeight } from './heightmap';
import { cellRects } from './rects';
import { triangulate } from './shapeMesh';

export interface StlOptions {
  viewFrom?: 'top' | 'bottom';
}

class Soup {
  buf = new Float32Array(12 * 4096);
  n = 0;

  tri(
    nx: number, ny: number, nz: number,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ) {
    if (this.n + 12 > this.buf.length) {
      const grown = new Float32Array(this.buf.length * 2);
      grown.set(this.buf);
      this.buf = grown;
    }
    const { buf, n } = this;
    buf[n] = nx; buf[n + 1] = ny; buf[n + 2] = nz;
    buf[n + 3] = ax; buf[n + 4] = ay; buf[n + 5] = az;
    buf[n + 6] = bx; buf[n + 7] = by; buf[n + 8] = bz;
    buf[n + 9] = cx; buf[n + 10] = cy; buf[n + 11] = cz;
    this.n += 12;
  }
}

export function buildStl(hm: HeightMap, opts: StlOptions = {}): Uint8Array {
  const { width: W, height: H, pixelToBin, alphaMask, physicalWidth, physicalHeight } = hm;
  if (W <= 0 || H <= 0) return writeStl(new Float32Array(0), 0);
  const fromTop = (opts.viewFrom ?? 'top') === 'top';

  const binH: number[] = [];
  const heights = new Float32Array(W * H);
  const labels = new Int32Array(W * H).fill(-1);
  for (let y = 0; y < H; y++) {
    const row = fromTop ? H - 1 - y : y;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (alphaMask && !alphaMask[i]) continue;
      const bin = pixelToBin[i];
      // float32 like the file, or rounding splits one height in two
      binH[bin] ??= Math.fround(binHeight(`bin_${bin}`, hm.binRecipes));
      heights[row * W + x] = binH[bin];
      if (binH[bin] > 0) labels[row * W + x] = bin;
    }
  }

  const dx = physicalWidth > 0 ? physicalWidth / W : 1;
  const dy = physicalHeight > 0 ? physicalHeight / H : 1;

  const soup = new Soup();
  const shift = hm.edgeShift && (fromTop ? flipShift(hm.edgeShift, W, H) : hm.edgeShift);
  if (!outlineSurface(soup, traceOutlines(W, H, labels, null, shift), binH, dx, dy)) {
    soup.n = 0;
    boxSurface(soup, W, H, heights, dx, dy);
  }
  return writeStl(soup.buf, soup.n / 12);
}

function outlineSurface(soup: Soup, o: Outlines, binH: number[], dx: number, dy: number): boolean {
  const heightOf = (label: number) => (label >= 0 ? binH[label] : 0);
  const inside = new Uint8Array(binH.length);
  const flat = (z: number): boolean => {
    const s = shapesOf(o, inside, true);
    const up = z > 0;
    for (let k = 0; k + 1 < s.shapeStart.length; k++) {
      const tris = triangulate(s, k);
      if (!tris) return false;
      for (let t = 0; t < tris.length; t += 3) {
        const a = tris[t] * 2, b = tris[t + (up ? 2 : 1)] * 2, c = tris[t + (up ? 1 : 2)] * 2;
        soup.tri(
          0, 0, up ? 1 : -1,
          s.points[a] * dx, s.points[a + 1] * dy, z,
          s.points[b] * dx, s.points[b + 1] * dy, z,
          s.points[c] * dx, s.points[c + 1] * dy, z,
        );
      }
    }
    return true;
  };
  for (const h of [...new Set(binH)].sort((a, b) => a - b)) {
    if (!(h > 0)) continue;
    binH.forEach((v, bin) => {
      inside[bin] = v === h ? 1 : 0;
    });
    if (!flat(h)) return false;
  }
  binH.forEach((v, bin) => {
    inside[bin] = v > 0 ? 1 : 0;
  });
  if (!flat(0)) return false;

  // A wall has to split where a neighbour's ends
  const ends = new Map<number, Set<number>>();
  const place = (p: number) => o.points[p * 2] * 0x200000 + o.points[p * 2 + 1];
  for (let a = 0; a < o.left.length; a++) {
    if (o.startNode[a] < 0) continue;
    for (const p of [o.arcStart[a], o.arcStart[a + 1] - 1]) {
      const at = ends.get(place(p)) ?? new Set();
      ends.set(place(p), at.add(heightOf(o.left[a])).add(heightOf(o.right[a])));
    }
  }
  const levels = (p: number, lo: number, hi: number) =>
    [...(ends.get(place(p)) ?? [])].filter((z) => z > lo && z < hi).sort((a, b) => a - b);
  for (let a = 0; a < o.left.length; a++) {
    const hl = heightOf(o.left[a]);
    const hr = heightOf(o.right[a]);
    if (hl === hr) continue;
    const lo = Math.min(hl, hr);
    const hi = Math.max(hl, hr);
    const p0 = o.arcStart[a];
    const p1 = o.arcStart[a + 1];
    const closed = o.startNode[a] < 0;
    const last = closed ? p1 - 1 : p1 - 2;
    for (let p = p0; p <= last; p++) {
      const q = p + 1 < p1 ? p + 1 : p0;
      let ax = o.points[p * 2] * dx, ay = o.points[p * 2 + 1] * dy;
      let bx = o.points[q * 2] * dx, by = o.points[q * 2 + 1] * dy;
      let za = [lo, ...(p === p0 && !closed ? levels(p, lo, hi) : []), hi];
      let zb = [lo, ...(p === last && !closed ? levels(q, lo, hi) : []), hi];
      if (hr > hl) {
        [ax, ay, bx, by, za, zb] = [bx, by, ax, ay, zb, za];
      }
      const len = Math.hypot(bx - ax, by - ay);
      if (len === 0) continue;
      const nx = -(by - ay) / len;
      const ny = (bx - ax) / len;
      for (let k = 0; k + 1 < za.length; k++) soup.tri(nx, ny, 0, bx, by, lo, ax, ay, za[k], ax, ay, za[k + 1]);
      for (let k = zb.length - 1; k > 0; k--) soup.tri(nx, ny, 0, ax, ay, hi, bx, by, zb[k], bx, by, zb[k - 1]);
    }
  }
  return true;
}

function boxSurface(soup: Soup, W: number, H: number, heights: Float32Array, dx: number, dy: number): void {
  const pushTri = soup.tri.bind(soup);

  const tops = cellRects(W, H, heights);
  for (let k = 0; k < tops.length; k += 5) {
    const X0 = tops[k] * dx, X1 = tops[k + 1] * dx;
    const Y0 = tops[k + 2] * dy, Y1 = tops[k + 3] * dy;
    const Z = tops[k + 4];
    pushTri(0, 0, 1,  X0, Y0, Z,  X1, Y0, Z,  X1, Y1, Z);
    pushTri(0, 0, 1,  X0, Y0, Z,  X1, Y1, Z,  X0, Y1, Z);
  }
  const bottoms = cellRects(W, H, heights.map((h) => (h > 0 ? 1 : 0)));
  for (let k = 0; k < bottoms.length; k += 5) {
    const X0 = bottoms[k] * dx, X1 = bottoms[k + 1] * dx;
    const Y0 = bottoms[k + 2] * dy, Y1 = bottoms[k + 3] * dy;
    pushTri(0, 0, -1,  X0, Y0, 0,  X1, Y1, 0,  X1, Y0, 0);
    pushTri(0, 0, -1,  X0, Y0, 0,  X0, Y1, 0,  X1, Y1, 0);
  }

  function heightAt(x: number, y: number): number {
    if (x < 0 || x >= W || y < 0 || y >= H) return 0;
    return heights[y * W + x];
  }

  for (let x = 0; x <= W; x++) {
    let y = 0;
    while (y < H) {
      const left = heightAt(x - 1, y);
      const right = heightAt(x, y);
      if (left === right) { y++; continue; }
      const zLow = Math.min(left, right);
      const zHigh = Math.max(left, right);
      const outwardPlusX = left > right;
      let y2 = y + 1;
      while (
        y2 < H &&
        heightAt(x - 1, y2) === left &&
        heightAt(x, y2) === right
      ) y2++;
      const Y0 = y * dy, Y1 = y2 * dy;
      const X = x * dx;
      if (outwardPlusX) {
        pushTri(1, 0, 0,  X, Y0, zLow,  X, Y1, zLow,  X, Y1, zHigh);
        pushTri(1, 0, 0,  X, Y0, zLow,  X, Y1, zHigh,  X, Y0, zHigh);
      } else {
        pushTri(-1, 0, 0,  X, Y0, zLow,  X, Y1, zHigh,  X, Y1, zLow);
        pushTri(-1, 0, 0,  X, Y0, zLow,  X, Y0, zHigh,  X, Y1, zHigh);
      }
      y = y2;
    }
  }

  for (let y = 0; y <= H; y++) {
    let x = 0;
    while (x < W) {
      const back = heightAt(x, y - 1);
      const front = heightAt(x, y);
      if (back === front) { x++; continue; }
      const zLow = Math.min(back, front);
      const zHigh = Math.max(back, front);
      const outwardPlusY = back > front;
      let x2 = x + 1;
      while (
        x2 < W &&
        heightAt(x2, y - 1) === back &&
        heightAt(x2, y) === front
      ) x2++;
      const X0 = x * dx, X1 = x2 * dx;
      const Y = y * dy;
      if (outwardPlusY) {
        pushTri(0, 1, 0,  X0, Y, zLow,  X1, Y, zHigh,  X1, Y, zLow);
        pushTri(0, 1, 0,  X0, Y, zLow,  X0, Y, zHigh,  X1, Y, zHigh);
      } else {
        pushTri(0, -1, 0,  X0, Y, zLow,  X1, Y, zLow,  X1, Y, zHigh);
        pushTri(0, -1, 0,  X0, Y, zLow,  X1, Y, zHigh,  X0, Y, zHigh);
      }
      x = x2;
    }
  }

}

function writeStl(tris: Float32Array, count: number): Uint8Array {
  const out = new Uint8Array(84 + count * 50);
  const dv = new DataView(out.buffer);
  const header = 'ChromaStack3D heightmap STL';
  for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i);
  dv.setUint32(80, count, true);
  let off = 84;
  for (let t = 0; t < count * 12; t += 12) {
    for (let k = 0; k < 12; k++) {
      dv.setFloat32(off, tris[t + k], true);
      off += 4;
    }
    off += 2; // attribute byte count
  }
  return out;
}
