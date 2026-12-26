import { rgbToHex, type RGB } from '../color/conversion';
import { quantizeImage } from '../image/quantize';
import type { PaletteBin } from '../image/contract';
import type { MeshColorSource, MeshData, MeshTexture, UnwrapMode } from './contract';

export interface ColorMap {
  texture: MeshTexture;
  uv: Float32Array | null;
  wrap: UnwrapMode | null;
}

const TWO_PI = Math.PI * 2;

export function solidTexture(c: RGB): MeshTexture {
  const b = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return { rgba: new Uint8ClampedArray([b(c.r), b(c.g), b(c.b), 255]), width: 1, height: 1 };
}

const GREY: RGB = { r: 0.8, g: 0.8, b: 0.8 };

export function resolveColorMap(mesh: MeshData, source: MeshColorSource): ColorMap {
  if (source.kind === 'own' && mesh.texture) return { texture: mesh.texture, uv: mesh.uv, wrap: null };
  if (source.kind === 'image') {
    if (source.mapping !== 'uv') return { texture: source.image, uv: null, wrap: source.mapping };
    if (mesh.uv && !mesh.packed) return { texture: source.image, uv: mesh.uv, wrap: null };
    if (mesh.packed) return { texture: source.image, uv: null, wrap: 'cylindrical' };
  }
  return { texture: solidTexture(source.kind === 'solid' ? source.color : GREY), uv: null, wrap: null };
}

// image centre faces -Y, same maths in GLSL in MeshPreview3D
export function wrapUv(
  mode: UnwrapMode,
  x: number,
  y: number,
  z: number,
  size: readonly [number, number, number],
  out: [number, number],
): void {
  if (mode === 'topDown') {
    out[0] = x / (size[0] || 1) + 0.5;
    out[1] = 0.5 - y / (size[1] || 1);
    return;
  }
  const u = (Math.atan2(y, x) + Math.PI / 2) / TWO_PI + 0.5;
  out[0] = u - Math.floor(u);
  if (mode === 'cylindrical') {
    out[1] = 1 - z / (size[2] || 1);
  } else {
    const lat = Math.atan2(z - size[2] / 2, Math.hypot(x, y));
    out[1] = 0.5 - lat / Math.PI;
  }
}

export type TexelLookup = (tri: number, x: number, y: number, z: number) => number;

export function texelLookup(
  positions: Float32Array,
  size: readonly [number, number, number],
  map: Pick<ColorMap, 'uv' | 'wrap'>,
  texWidth: number,
  texHeight: number,
): TexelLookup {
  const { uv, wrap } = map;
  const st: [number, number] = [0, 0];
  const texel = (s: number, t: number) => {
    const px = Math.min(texWidth - 1, Math.max(0, Math.floor(s * texWidth)));
    const py = Math.min(texHeight - 1, Math.max(0, Math.floor(t * texHeight)));
    return py * texWidth + px;
  };
  if (wrap) {
    return (_tri, x, y, z) => {
      wrapUv(wrap, x, y, z, size, st);
      return texel(st[0], st[1]);
    };
  }
  if (!uv) return () => 0;
  return (tri, x, y, z) => {
    const p = tri * 9;
    const ax = positions[p], ay = positions[p + 1], az = positions[p + 2];
    const e1x = positions[p + 3] - ax, e1y = positions[p + 4] - ay, e1z = positions[p + 5] - az;
    const e2x = positions[p + 6] - ax, e2y = positions[p + 7] - ay, e2z = positions[p + 8] - az;
    const qx = x - ax, qy = y - ay, qz = z - az;
    const d11 = e1x * e1x + e1y * e1y + e1z * e1z;
    const d12 = e1x * e2x + e1y * e2y + e1z * e2z;
    const d22 = e2x * e2x + e2y * e2y + e2z * e2z;
    const q1 = qx * e1x + qy * e1y + qz * e1z;
    const q2 = qx * e2x + qy * e2y + qz * e2z;
    const den = d11 * d22 - d12 * d12;
    let b = 0;
    let c = 0;
    if (den > 1e-20) {
      b = Math.min(1, Math.max(0, (d22 * q1 - d12 * q2) / den));
      c = Math.min(1 - b, Math.max(0, (d11 * q2 - d12 * q1) / den));
    }
    const a = 1 - b - c;
    const o = tri * 6;
    return texel(
      a * uv[o] + b * uv[o + 2] + c * uv[o + 4],
      a * uv[o + 1] + b * uv[o + 3] + c * uv[o + 5],
    );
  };
}

export function usedTexels(uv: Float32Array | null, width: number, height: number): Uint8Array | null {
  if (!uv) return null;
  const hit = new Uint8Array(width * height);
  const clampX = (v: number) => Math.min(width - 1, Math.max(0, v));
  const clampY = (v: number) => Math.min(height - 1, Math.max(0, v));
  for (let o = 0; o < uv.length; o += 6) {
    const ax = uv[o] * width, ay = uv[o + 1] * height;
    const bx = uv[o + 2] * width, by = uv[o + 3] * height;
    const cx = uv[o + 4] * width, cy = uv[o + 5] * height;
    if (!Number.isFinite(ax + ay + bx + by + cx + cy)) continue;
    for (const [x, y] of [[ax, ay], [bx, by], [cx, cy]]) hit[clampY(Math.floor(y)) * width + clampX(Math.floor(x))] = 1;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (area === 0) continue;
    const x0 = clampX(Math.floor(Math.min(ax, bx, cx)));
    const x1 = clampX(Math.floor(Math.max(ax, bx, cx)));
    const y0 = clampY(Math.floor(Math.min(ay, by, cy)));
    const y1 = clampY(Math.floor(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - ax, py = y + 0.5 - ay;
        const w1 = (px * (cy - ay) - (cx - ax) * py) / area;
        const w2 = ((bx - ax) * py - px * (by - ay)) / area;
        if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) hit[y * width + x] = 1;
      }
    }
  }
  const out = hit.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!hit[y * width + x]) continue;
      if (x > 0) out[y * width + x - 1] = 1;
      if (x < width - 1) out[y * width + x + 1] = 1;
      if (y > 0) out[(y - 1) * width + x] = 1;
      if (y < height - 1) out[(y + 1) * width + x] = 1;
    }
  }
  return out;
}

export interface QuantizedTexture {
  bins: PaletteBin[];
  texelToBin: Uint8Array;
}

export function quantizeTexture(source: MeshTexture, paletteSize: number, used?: Uint8Array | null): QuantizedTexture {
  let tex = source;
  if (used) {
    const rgba = source.rgba.slice();
    for (let i = 0; i < used.length; i++) rgba[i * 4 + 3] = used[i] ? 255 : 0;
    tex = { ...source, rgba };
  }
  const n = tex.width * tex.height;
  const k = Math.max(1, Math.min(32, Math.round(paletteSize)));
  const exact = exactPalette(tex, k);
  if (exact) return exact;
  if (k === 1) return onePalette(tex);
  const q = quantizeImage(tex.rgba, tex.width, tex.height, { paletteSize: k });
  const texelToBin = new Uint8Array(n);
  texelToBin.set(q.pixelToBin);
  return { bins: q.bins, texelToBin };
}

function bin(i: number, r: number, g: number, b: number, count: number, total: number): PaletteBin {
  const color = { r: r / 255, g: g / 255, b: b / 255 };
  return { id: `bin_${i}`, color, hex: rgbToHex(color), weight: count / Math.max(1, total), pixelCount: count };
}

function exactPalette(tex: MeshTexture, k: number): QuantizedTexture | null {
  const n = tex.width * tex.height;
  const d = tex.rgba;
  const index = new Map<number, number>();
  const counts: number[] = [];
  const texelToBin = new Uint8Array(n);
  let opaque = 0;
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3] < 8) continue;
    const key = (d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2];
    let b = index.get(key);
    if (b === undefined) {
      if (index.size === k) return null;
      b = index.size;
      index.set(key, b);
      counts.push(0);
    }
    counts[b]++;
    opaque++;
    texelToBin[i] = b;
  }
  if (index.size === 0) return { bins: [bin(0, 204, 204, 204, n, n)], texelToBin };
  const bins = [...index.keys()].map((key, i) =>
    bin(i, key >> 16, (key >> 8) & 255, key & 255, counts[i], opaque),
  );
  return { bins, texelToBin };
}

function onePalette(tex: MeshTexture): QuantizedTexture {
  const n = tex.width * tex.height;
  const d = tex.rgba;
  let r = 0, g = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3] < 8) continue;
    r += d[i * 4];
    g += d[i * 4 + 1];
    b += d[i * 4 + 2];
    c++;
  }
  c = Math.max(1, c);
  return { bins: [bin(0, r / c, g / c, b / c, c, c)], texelToBin: new Uint8Array(n) };
}
