import { describe, it, expect } from 'vitest';
import { quantizeTexture, resolveColorMap, texelLookup, usedTexels, wrapUv } from '../colorMap';
import type { MeshTexture } from '../contract';
import { findPrinter } from '../../export/bambuProject';
import { DEFAULT_AMS_PRESET, DEFAULT_BASE, DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { DEFAULT_SETTINGS } from '../../../store/defaults';
import { defaultHeightMm, finishMesh, maxHeightMm, MeshLoadError, minHeightMm, reorient } from '../loadModel';
import { assemble } from '../atlas';
import { parseGlb as readGlb, type GltfEnv } from '../parseGltf';
import { parseObj as readObj } from '../parseObj';
import { parseStl } from '../parseStl';
import { sampleMesh } from '../sample';
import { solveMesh } from '../solveMesh';
import { boxSoup, cylinderSoup, sphereSoup } from './solids';
import { weld } from '../weld';
import { flipTriangle, orientShells, signedVolume } from '../orient';
import { voxelize } from '../printable';

function binaryStl(tris: number[][]): ArrayBuffer {
  const buf = new ArrayBuffer(84 + tris.length * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, tris.length, true);
  tris.forEach((t, i) => t.forEach((v, j) => dv.setFloat32(84 + i * 50 + 12 + j * 4, v, true)));
  return buf;
}

function glb(json: object, bin: Uint8Array): ArrayBuffer {
  const pad = (b: Uint8Array, fill: number) => {
    const out = new Uint8Array(Math.ceil(b.length / 4) * 4).fill(fill);
    out.set(b);
    return out;
  };
  const j = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const b = pad(bin, 0);
  const out = new Uint8Array(12 + 8 + j.length + 8 + b.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, j.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(j, 20);
  dv.setUint32(20 + j.length, b.length, true);
  dv.setUint32(24 + j.length, 0x004e4942, true);
  out.set(b, 28 + j.length);
  return out.buffer;
}

const noImages = () => Promise.reject(new Error('no image expected'));

const parseGlb = async (buf: ArrayBuffer, decode: GltfEnv['decode']) => assemble((await readGlb(buf, { decode })).parts);
const parseObj = async (text: string) => assemble((await readObj(text)).parts);

function triangleGlb(material: object, withUv: boolean, extra: object = {}) {
  const f = new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 1, 1, 1, 0, 0]);
  const idx = new Uint16Array([0, 1, 2, 0]);
  const bin = new Uint8Array(f.byteLength + idx.byteLength + 4);
  bin.set(new Uint8Array(f.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), f.byteLength);
  bin.set([1, 2, 3, 4], f.byteLength + idx.byteLength);
  return glb(
    {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, translation: [5, 0, 0], scale: [2, 2, 2] }],
      meshes: [{ primitives: [{ attributes: withUv ? { POSITION: 0, TEXCOORD_0: 1 } : { POSITION: 0 }, indices: 2, material: 0 }] }],
      materials: [material],
      textures: [{ source: 0 }],
      images: [{ bufferView: 3, mimeType: 'image/png' }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
        { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
        { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 36 },
        { buffer: 0, byteOffset: 36, byteLength: 24 },
        { buffer: 0, byteOffset: 60, byteLength: 6 },
        { buffer: 0, byteOffset: 68, byteLength: 4 },
      ],
      ...extra,
    },
    bin,
  );
}

describe('parsers', () => {
  it('reads binary and ASCII STL', () => {
    const tri = [0, 0, 0, 10, 0, 0, 0, 0, 5];
    expect(Array.from(parseStl(binaryStl([tri, tri])).positions)).toEqual([...tri, ...tri]);
    const ascii = 'solid a\nfacet normal 0 0 0\nouter loop\nvertex 0 0 0\nvertex 1e1 0 0\nvertex 0 0 5.0\nendloop\nendfacet\nendsolid';
    expect(Array.from(parseStl(new TextEncoder().encode(ascii).buffer as ArrayBuffer).positions)).toEqual(tri);
    expect(() => parseStl(new TextEncoder().encode('solid nothing').buffer as ArrayBuffer)).toThrow(MeshLoadError);
  });

  it('reads OBJ faces, quads and texture coordinates', async () => {
    const raw = await parseObj('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nf 1/1 2/2 3/3 4/4\n');
    expect(raw.positions).toHaveLength(18);
    expect(raw.texture).toBeNull();
    expect(Array.from(raw.uv!.slice(0, 6))).toEqual([0, 1, 1, 1, 1, 0]);
    expect(Array.from((await parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nf -3 -2 -1')).positions)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  });

  it('reads OBJ vertex colours into one texel per triangle', async () => {
    const raw = await parseObj('v 0 0 0 1 0 0\nv 1 0 0 1 0 0\nv 0 1 0 1 0 0\nf 1 2 3');
    expect(Array.from(raw.texture!.rgba)).toEqual([255, 0, 0, 255]);
    expect(raw.uv).toHaveLength(6);
  });

  it('reads a GLB: node transform, indices, material colour', async () => {
    const raw = await parseGlb(triangleGlb({ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }, false), noImages);
    expect(Array.from(raw.positions)).toEqual([5, 0, 0, 7, 0, 0, 5, 4, 0]);
    expect(Array.from(raw.texture!.rgba)).toEqual([255, 0, 0, 255]);
    const mesh = finishMesh(raw, 'tri.glb', 'glb');
    expect(mesh.size.map((v) => Math.round(v * 1e3) / 1e3)).toEqual([2, 0, 4]);
    expect(mesh.unitMm).toBe(1000);
  });

  it('keeps the texture and UVs of a textured GLB', async () => {
    const texture: MeshTexture = { rgba: new Uint8ClampedArray(16).fill(200), width: 2, height: 2 };
    let seen = 0;
    const raw = await parseGlb(triangleGlb({ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }, true), async (bytes, mime) => {
      seen = bytes.length;
      expect(mime).toBe('image/png');
      return texture;
    });
    expect(seen).toBe(4);
    expect(raw.texture).toBe(texture);
    expect(Array.from(raw.uv!)).toEqual([0, 1, 1, 1, 0, 0]);
  });

  it('refuses a broken GLB', async () => {
    await expect(parseGlb(new ArrayBuffer(40), noImages)).rejects.toMatchObject({ code: 'broken' });
  });
});

describe('model set-up', () => {
  it('stands the model on the plate, centred', () => {
    const mesh = finishMesh({ positions: boxSoup(4, 6, 8).map((v) => v + 3), uv: null, texture: null }, 'a.stl', 'stl');
    expect(mesh.size).toEqual([4, 6, 8]);
    let minZ = Infinity;
    let sumX = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      minZ = Math.min(minZ, mesh.positions[i + 2]);
      sumX += mesh.positions[i];
    }
    expect(minZ).toBe(0);
    expect(sumX).toBeCloseTo(0);
  });

  it.each([
    ['stl', [4, 6, 8]],
    ['ply', [4, 6, 8]],
    ['3mf', [4, 6, 8]],
    ['obj', [4, 8, 6]],
    ['gltf', [4, 8, 6]],
  ] as const)('stands a %s file up', (format, size) => {
    expect(finishMesh({ positions: boxSoup(4, 6, 8), uv: null, texture: null }, 'a', format).size).toEqual(size);
  });

  it('tips the model over a quarter turn at a time', () => {
    const mesh = finishMesh({ positions: boxSoup(4, 6, 8), uv: null, texture: null }, 'a.stl', 'stl');
    expect(reorient(mesh, 'x').size).toEqual([4, 8, 6]);
    expect(reorient(mesh, 'y').size).toEqual([8, 6, 4]);
    for (const axis of ['x', 'y'] as const) {
      let m = mesh;
      for (let i = 0; i < 4; i++) m = reorient(m, axis);
      expect(Array.from(m.positions)).toEqual(Array.from(mesh.positions));
      expect(m.source).toBe(mesh.source);
    }
  });

  it('tips the top to the front or to the right and settles on the plate', () => {
    const soup = new Float32Array([0, 0, 0, 2, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 10, 0, 2, 0]);
    const mesh = finishMesh({ positions: soup, uv: null, texture: null }, 'a.stl', 'stl');
    const top = (m: typeof mesh) => Array.from(m.positions.slice(6, 9));
    expect(top(mesh)).toEqual([-1, -1, 10]);
    const forward = reorient(mesh, 'x');
    expect(forward.size).toEqual([2, 10, 2]);
    expect(top(forward)).toEqual([-1, -5, 0]);
    const sideways = reorient(mesh, 'y');
    expect(sideways.size).toEqual([10, 2, 2]);
    expect(top(sideways)).toEqual([5, -1, 2]);
    const sheet = finishMesh({ positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 0, 4]), uv: null, texture: null }, 'b.stl', 'stl');
    expect(reorient(sheet, 'y').size).toEqual([4, 0, 2]);
    expect(reorient(sheet, 'x')).toBe(sheet);
  });

  it('keeps a plausible size and scales the rest to 40 mm', () => {
    const mm = finishMesh({ positions: boxSoup(30, 20, 60), uv: null, texture: null }, 'a.stl', 'stl');
    expect(defaultHeightMm(mm)).toBe(60);
    const metres = finishMesh({ positions: boxSoup(0.03, 0.06, 0.02), uv: null, texture: null }, 'a.glb', 'glb');
    expect(defaultHeightMm(metres)).toBe(60);
    const huge = finishMesh({ positions: boxSoup(2000, 1000, 500), uv: null, texture: null }, 'a.stl', 'stl');
    expect(defaultHeightMm(huge)).toBe(10);
  });

  it('caps the height at what the printer takes', () => {
    const post = finishMesh({ positions: boxSoup(10, 10, 100), uv: null, texture: null }, 'a.stl', 'stl');
    expect(maxHeightMm(post, findPrinter('P1S'))).toBe(250);
    expect(maxHeightMm(post, findPrinter('A1 mini'))).toBe(180);
    expect(maxHeightMm(post, null)).toBe(250);
    const slab = finishMesh({ positions: boxSoup(100, 50, 20), uv: null, texture: null }, 'a.stl', 'stl');
    expect(maxHeightMm(slab, findPrinter('A1'))).toBeCloseTo(49.2);
    expect(maxHeightMm(slab, findPrinter('A1 mini'))).toBe(34);
  });

  it('lets a flat model keep its height', () => {
    const relief = finishMesh({ positions: boxSoup(100, 100, 2), uv: null, texture: null }, 'a.stl', 'stl');
    expect(minHeightMm(relief)).toBe(2);
    expect(maxHeightMm(relief, findPrinter('P1S'))).toBeCloseTo(4.6);
    const post = finishMesh({ positions: boxSoup(10, 10, 100), uv: null, texture: null }, 'a.stl', 'stl');
    expect(minHeightMm(post)).toBe(5);
    expect(minHeightMm(post, 1.2)).toBe(1.2);
    const foil = finishMesh({ positions: boxSoup(100, 100, 0.2), uv: null, texture: null }, 'a.stl', 'stl');
    expect(minHeightMm(foil)).toBe(0.6);
    expect(maxHeightMm(foil, findPrinter('P1S'))).toBe(0.6);
  });

  it('ships a sample the default spools print well', () => {
    const mesh = sampleMesh('s');
    const plan = solveMesh({
      positions: mesh.positions,
      size: mesh.size,
      scale: 1,
      uv: mesh.uv,
      wrap: null,
      texture: mesh.texture!,
      colors: 5,
      solve: {
        filaments: DEFAULT_FILAMENTS,
        amsSlots: DEFAULT_AMS_PRESET,
        baseFilamentId: DEFAULT_BASE,
        baseThickness: 0.8,
        settings: { ...DEFAULT_SETTINGS, layerStep: 0.12 },
      },
    });
    expect(plan.watertight).toBe(true);
    for (const b of plan.bins) expect(b.wall.deltaE).toBeLessThan(3);
  });

  it('plans an inside-out model like the same model the right way round', () => {
    const mesh = sampleMesh('s');
    const request = (positions: Float32Array, uv: Float32Array | null) => ({
      positions,
      size: mesh.size,
      scale: 0.5,
      uv,
      wrap: null,
      texture: mesh.texture!,
      colors: 3,
      solve: {
        filaments: DEFAULT_FILAMENTS,
        amsSlots: DEFAULT_AMS_PRESET,
        baseFilamentId: DEFAULT_BASE,
        baseThickness: 0.8,
        settings: { ...DEFAULT_SETTINGS, layerStep: 0.2 },
      },
    });
    const good = solveMesh(request(mesh.positions, mesh.uv));
    const positions = mesh.positions.slice();
    const uv = mesh.uv!.slice();
    for (let t = 0; t < positions.length / 9; t++) flipTriangle(positions, uv, t);
    expect(signedVolume(positions)).toBeLessThan(0);
    const turned = solveMesh(request(positions, uv));
    expect(turned.print.toolChanges).toBe(good.print.toolChanges);
    expect(turned.print.toolChanges).toBeGreaterThan(0);
    expect(turned.flatZ).toEqual(good.flatZ);
    expect(signedVolume(positions)).toBeLessThan(0);
  });

  it('turns a single inverted shell inside a good model, so it fills', () => {
    const outer = boxSoup(20, 20, 20);
    const inner = boxSoup(8, 8, 8).map((v, i) => (i % 3 === 2 ? v + 6 : v));
    for (let t = 0; t < 12; t++) flipTriangle(inner, null, t);
    const positions = new Float32Array([...outer, ...inner]);
    const size: [number, number, number] = [20, 20, 20];
    const cells = (p: Float32Array) =>
      voxelize({ positions: p, size, uv: null, wrap: null, texWidth: 1, texHeight: 1, texelToBin: new Uint8Array(1), bins: [{ wall: [1], flat: [] }], base: 0, layerStep: 0.2 }).layerCells[50];
    const hollow = cells(positions);
    expect(orientShells({ positions, uv: null, texture: null })).toBe(12);
    expect(signedVolume(positions.subarray(108))).toBeGreaterThan(0);
    expect(cells(positions)).toBeGreaterThan(hollow);
    expect(cells(positions)).toBe(cells(outer));
    expect(orientShells({ positions, uv: null, texture: null })).toBe(0);
  });

  it('builds closed, outward-facing solids', () => {
    const solids = [boxSoup(2, 3, 4), cylinderSoup(5, 10, 24).positions, sphereSoup(5, 16).positions, sampleMesh('s').positions];
    for (const p of solids) {
      expect(weld(p).openEdges).toBe(0);
      let volume = 0;
      for (let t = 0; t < p.length; t += 9) {
        volume += p[t] * (p[t + 4] * p[t + 8] - p[t + 5] * p[t + 7]) - p[t + 1] * (p[t + 3] * p[t + 8] - p[t + 5] * p[t + 6]) + p[t + 2] * (p[t + 3] * p[t + 7] - p[t + 4] * p[t + 6]);
      }
      expect(volume).toBeGreaterThan(0);
    }
  });
});

describe('colour map', () => {
  const size: [number, number, number] = [20, 20, 30];
  const st: [number, number] = [0, 0];

  it('wraps round the Z axis with the image centre at the front', () => {
    wrapUv('cylindrical', 0, -10, 30, size, st);
    expect(st[0]).toBeCloseTo(0.5);
    expect(st[1]).toBeCloseTo(0);
    wrapUv('cylindrical', 10, 0, 0, size, st);
    expect(st[0]).toBeCloseTo(0.75);
    expect(st[1]).toBeCloseTo(1);
    wrapUv('spherical', 0, -10, 15, size, st);
    expect(st[1]).toBeCloseTo(0.5);
    wrapUv('topDown', -10, 10, 5, size, st);
    expect(st).toEqual([0, 0]);
  });

  it('looks colours up per point, not per triangle', () => {
    const positions = new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 10]);
    const uv = new Float32Array([0, 0, 1, 0, 0, 1]);
    const lookup = texelLookup(positions, size, { uv, wrap: null }, 4, 4);
    expect(lookup(0, 0.1, 0, 0.1)).toBe(0);
    expect(lookup(0, 9, 0, 0.5)).toBe(3);
    expect(lookup(0, 0.5, 0, 9)).toBe(12);
    const wrapped = texelLookup(positions, size, { uv: null, wrap: 'cylindrical' }, 4, 2);
    expect(wrapped(0, 0, -10, 29)).toBe(2);
    expect(wrapped(0, 0, -10, 1)).toBe(6);
  });

  it('keeps a small palette exactly and merges a large one', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255]);
    const q = quantizeTexture({ rgba, width: 4, height: 1 }, 4);
    expect(q.bins.map((b) => b.hex)).toEqual(['#ff0000', '#00ff00', '#0000ff']);
    expect(Array.from(q.texelToBin)).toEqual([0, 1, 0, 2]);
    expect(q.bins[0].weight).toBeCloseTo(0.5);
    const two = quantizeTexture({ rgba, width: 4, height: 1 }, 2);
    expect(two.bins).toHaveLength(2);
    expect(quantizeTexture({ rgba, width: 4, height: 1 }, 1).bins).toHaveLength(1);
  });

  it('takes the palette from the texels the model uses', () => {
    const rgba = new Uint8ClampedArray(64);
    for (let i = 0; i < 16; i++) rgba.set([0, 0, 0, 255], i * 4);
    for (const i of [0, 1, 4]) rgba.set([255, 0, 0, 255], i * 4);
    rgba.set([0, 0, 255, 255], 15 * 4);
    const tex = { rgba, width: 4, height: 4 };
    const used = usedTexels(new Float32Array([0, 0, 0.5, 0, 0, 0.5, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9]), 4, 4)!;
    expect(Array.from(used)).toEqual([1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1]);
    expect(usedTexels(null, 4, 4)).toBeNull();
    expect(quantizeTexture(tex, 3).bins.find((b) => b.hex === '#000000')!.weight).toBeCloseTo(12 / 16);
    const q = quantizeTexture(tex, 3, used);
    expect(q.bins.find((b) => b.hex === '#ff0000')!.weight).toBeCloseTo(3 / 13);
    expect(q.bins.find((b) => b.hex === '#0000ff')!.weight).toBeCloseTo(1 / 13);
    expect(q.texelToBin[0]).toBe(q.bins.findIndex((b) => b.hex === '#ff0000'));
    expect(tex.rgba[3]).toBe(255);
  });

  it('falls back to a single colour without a usable source', () => {
    const mesh = finishMesh({ positions: boxSoup(4, 6, 8), uv: null, texture: null }, 'a.stl', 'stl');
    const map = resolveColorMap(mesh, { kind: 'own' });
    expect(map.texture.width).toBe(1);
    expect(map.wrap).toBeNull();
    const image: MeshTexture = { rgba: new Uint8ClampedArray(4), width: 1, height: 1 };
    expect(resolveColorMap(mesh, { kind: 'image', mapping: 'uv', image }).texture).not.toBe(image);
    expect(resolveColorMap(mesh, { kind: 'image', mapping: 'spherical', image }).wrap).toBe('spherical');
  });
});
