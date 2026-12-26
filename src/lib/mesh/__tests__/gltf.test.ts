import { describe, it, expect } from 'vitest';
import { assemble, fillTransparent, type Part } from '../atlas';
import type { MeshTexture } from '../contract';
import type { RawModel } from '../loadModel';
import { parseGltf, type Codecs, type GltfEnv } from '../parseGltf';

function flat(r: number, g: number, b: number, size = 4, a = 255): MeshTexture {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) rgba.set([r, g, b, a], i * 4);
  return { rgba, width: size, height: size };
}

function colorAt(raw: RawModel, tri: number, a = 1 / 3, b = 1 / 3): number[] {
  const t = raw.texture!;
  const uv = raw.uv!;
  const c = 1 - a - b;
  const u = a * uv[tri * 6] + b * uv[tri * 6 + 2] + c * uv[tri * 6 + 4];
  const v = a * uv[tri * 6 + 1] + b * uv[tri * 6 + 3] + c * uv[tri * 6 + 5];
  const o = (Math.min(t.height - 1, Math.floor(v * t.height)) * t.width + Math.min(t.width - 1, Math.floor(u * t.width))) * 4;
  return Array.from(t.rgba.subarray(o, o + 3));
}

const TRI = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const part = (over: Partial<Part>): Part => ({ positions: TRI, uv: new Float32Array([0, 0, 1, 0, 0, 1]), image: null, tint: [1, 1, 1], colors: null, ...over });

describe('atlas', () => {
  it('packs several pictures, a tinted one and a plain colour', () => {
    const red = flat(255, 0, 0);
    const blue = flat(0, 0, 255, 8);
    const raw = assemble([
      part({ image: red }),
      part({ image: blue }),
      part({ image: flat(255, 255, 255), tint: [1, 0, 0] }),
      part({ uv: null, tint: [0, 1, 0] }),
    ]);
    expect(raw.packed).toBe(true);
    expect(raw.positions).toHaveLength(36);
    for (const [a, b] of [[1 / 3, 1 / 3], [0.98, 0.01], [0.01, 0.98], [0.01, 0.01], [1, 0], [0, 1], [0, 0]]) {
      expect(colorAt(raw, 0, a, b)).toEqual([255, 0, 0]);
      expect(colorAt(raw, 1, a, b)).toEqual([0, 0, 255]);
      expect(colorAt(raw, 2, a, b)).toEqual([255, 0, 0]);
      expect(colorAt(raw, 3, a, b)).toEqual([0, 255, 0]);
    }
    expect(Math.max(raw.texture!.width, raw.texture!.height)).toBeLessThan(40);
  });

  it('keeps one untinted picture as it is', () => {
    const image = flat(9, 9, 9);
    const raw = assemble([part({ image, uv: new Float32Array([3, -2, 4, -2, 3, -1]) }), part({ image })]);
    expect(raw.texture).toBe(image);
    expect(raw.packed).toBe(false);
    expect(Array.from(raw.uv!.subarray(0, 6))).toEqual([0, 0, 1, 0, 0, 1]);
  });

  it('repeats a picture under a triangle that spans two tiles, up to a limit', () => {
    const image = flat(0, 0, 0, 2);
    image.rgba.set([255, 255, 255, 255], 0);
    const raw = assemble([
      part({ image, uv: new Float32Array([0, 0, 2, 0, 0, 2]) }),
      part({ image, uv: new Float32Array([0, 0, 40, 0, 0, 40]) }),
    ]);
    expect(colorAt(raw, 0, 0.99, 0.005)).toEqual([255, 255, 255]);
    expect(colorAt(raw, 0, 0.49, 0.5)).toEqual([255, 255, 255]);
    expect(colorAt(raw, 0, 0.5, 0.375)).toEqual([0, 0, 0]);
    const mean = colorAt(raw, 1);
    expect(mean[0]).toBeGreaterThan(100);
    expect(mean[0]).toBeLessThan(160);
    expect(colorAt(raw, 1, 0.9, 0.05)).toEqual(mean);
  });

  it('shrinks pictures that would not fit', () => {
    const big = (v: number): MeshTexture => ({ rgba: new Uint8ClampedArray(1024 * 1024 * 4).fill(v), width: 1024, height: 1024 });
    const raw = assemble([10, 60, 110, 160, 210].map((v) => part({ image: big(v) })));
    expect(raw.texture!.width).toBeLessThanOrEqual(2048);
    expect(raw.texture!.height).toBeLessThanOrEqual(2048);
    expect(colorAt(raw, 3)).toEqual([160, 160, 160]);
  });

  it('gives triangle colours one texel per colour', () => {
    const raw = assemble([part({ uv: null, colors: new Float32Array([1, 0, 0]) }), part({ uv: null, colors: new Float32Array([1, 0, 0]) }), part({ uv: null, colors: new Float32Array([0, 0, 1]) })]);
    expect(raw.texture!.width * raw.texture!.height).toBeLessThanOrEqual(4);
    expect(colorAt(raw, 1)).toEqual([255, 0, 0]);
    expect(colorAt(raw, 2)).toEqual([0, 0, 255]);
  });

  it('has no colours to offer for a plain white model', () => {
    const raw = assemble([part({}), part({})]);
    expect(raw.texture).toBeNull();
    expect(raw.uv).toHaveLength(12);
    expect(assemble([part({}), part({ uv: null })]).uv).toBeNull();
  });

  it('fills transparent texels from their opaque neighbours', () => {
    const t: MeshTexture = { rgba: new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 0, 200, 100, 50, 255, 0, 0, 0, 0]), width: 4, height: 1 };
    fillTransparent(t);
    expect(Array.from(t.rgba)).toEqual([200, 100, 50, 255, 200, 100, 50, 255, 200, 100, 50, 255, 200, 100, 50, 255]);
    const none = flat(0, 0, 0, 2, 0);
    fillTransparent(none);
    expect(Array.from(none.rgba.subarray(0, 4))).toEqual([204, 204, 204, 255]);
  });
});

function b64(bytes: Uint8Array): string {
  return `data:application/octet-stream;base64,${Buffer.from(bytes).toString('base64')}`;
}

function bytesOf(...chunks: (Float32Array | Uint16Array | Uint8Array)[]): { bytes: Uint8Array; at: number[] } {
  const at: number[] = [];
  let n = 0;
  for (const c of chunks) {
    at.push(n);
    n += Math.ceil(c.byteLength / 4) * 4;
  }
  const bytes = new Uint8Array(n);
  chunks.forEach((c, i) => bytes.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), at[i]));
  return { bytes, at };
}

const POS = new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0]);
const UV0 = new Float32Array([0, 0, 1, 0, 0, 1]);
const UV1 = new Float32Array([0.5, 0.5, 0.75, 0.5, 0.5, 0.75]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const KTX = new Uint8Array([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb]);

function doc(material: object, extra: Record<string, unknown> = {}) {
  const { bytes, at } = bytesOf(POS, UV0, UV1, PNG, WEBP, KTX);
  return {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1, TEXCOORD_1: 2 }, material: 0 }] }],
    materials: [material],
    textures: [{ source: 0 }, { extensions: { EXT_texture_webp: { source: 1 } } }, { extensions: { KHR_texture_basisu: { source: 2 } } }],
    images: [{ bufferView: 3, mimeType: 'image/png' }, { bufferView: 4, mimeType: 'image/webp' }, { bufferView: 5, mimeType: 'image/ktx2' }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
    ],
    bufferViews: [POS, UV0, UV1, PNG, WEBP, KTX].map((c, i) => ({ buffer: 0, byteOffset: at[i], byteLength: c.byteLength })),
    buffers: [{ uri: b64(bytes), byteLength: bytes.length }],
    ...extra,
  };
}

const texture = flat(10, 20, 30);
const decoded: string[] = [];
const env: GltfEnv = {
  decode: async (_bytes, mime) => {
    decoded.push(mime);
    return texture;
  },
};
const base = (info: object) => ({ pbrMetallicRoughness: { baseColorTexture: info } });
const near = (a: ArrayLike<number>, b: number[]) => Array.from(a).forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));

describe('glTF', () => {
  it('finds a WebP picture through its extension', async () => {
    decoded.length = 0;
    const { parts, notices } = await parseGltf(doc(base({ index: 1 })), null, env);
    expect(decoded).toEqual(['image/webp']);
    expect(parts[0].image).toBe(texture);
    expect(notices).toEqual([]);
  });

  it('loads the shape of a model with KTX2 pictures and says so', async () => {
    const { parts, notices } = await parseGltf(doc(base({ index: 2 })), null, env);
    expect(parts[0].image).toBeNull();
    expect(parts[0].positions).toHaveLength(9);
    expect(notices).toEqual([{ key: 'mesh.notice.ktx2', name: undefined }]);
  });

  it('uses the UV set the material names', async () => {
    const { parts } = await parseGltf(doc(base({ index: 0, texCoord: 1 })), null, env);
    near(parts[0].uv!, Array.from(UV1));
  });

  it('applies a texture transform', async () => {
    const tf = { offset: [0.5, 0.25], scale: [2, 4], rotation: Math.PI / 2, texCoord: 0 };
    const { parts } = await parseGltf(doc(base({ index: 0, texCoord: 1, extensions: { KHR_texture_transform: tf } })), null, env);
    near(parts[0].uv!, [0.5, 0.25, 0.5, -1.75, 4.5, 0.25]);
  });

  it('reads sparse accessors and a missing picture file', async () => {
    const { bytes, at } = bytesOf(POS, new Uint16Array([2]), new Float32Array([0, 5, 0]));
    const d = doc(base({ index: 0 }), {
      images: [{ uri: 'tex/skin.png' }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', sparse: { count: 1, indices: { bufferView: 1, componentType: 5123 }, values: { bufferView: 2 } } }],
      bufferViews: [{ buffer: 0, byteOffset: at[0], byteLength: 36 }, { buffer: 0, byteOffset: at[1], byteLength: 2 }, { buffer: 0, byteOffset: at[2], byteLength: 12 }],
      buffers: [{ uri: b64(bytes), byteLength: bytes.length }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    });
    const { parts, notices } = await parseGltf(d, null, env);
    expect(Array.from(parts[0].positions.subarray(6))).toEqual([0, 5, 0]);
    expect(notices).toEqual([]);
    d.meshes[0].primitives[0].attributes = { POSITION: 0, TEXCOORD_0: 0 } as never;
    expect((await parseGltf(d, null, env)).notices).toEqual([{ key: 'mesh.notice.texture', name: 'skin.png' }]);
  });

  it('names the buffer file that was not dropped', async () => {
    const d = doc({}, { buffers: [{ uri: 'models/scene.bin', byteLength: 4 }] });
    await expect(parseGltf(d, null, env)).rejects.toMatchObject({ code: 'missing', file: 'scene.bin' });
    const { bytes } = bytesOf(POS, UV0, UV1, PNG, WEBP, KTX);
    const found = await parseGltf(d, null, { ...env, file: (uri) => (uri === 'models/scene.bin' ? bytes : undefined) });
    expect(found.parts[0].positions).toHaveLength(9);
  });

  it('folds one vertex colour into the tint and keeps varying ones per triangle', async () => {
    const colors = (c: number[]) => {
      const { bytes, at } = bytesOf(POS, new Float32Array(c));
      return doc({ pbrMetallicRoughness: { baseColorFactor: [0.5, 1, 1, 1] } }, {
        meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 }, material: 0 }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' }],
        bufferViews: [{ buffer: 0, byteOffset: at[0], byteLength: 36 }, { buffer: 0, byteOffset: at[1], byteLength: 36 }],
        buffers: [{ uri: b64(bytes), byteLength: bytes.length }],
      });
    };
    const same = (await parseGltf(colors([1, 0.5, 0, 1, 0.5, 0, 1, 0.5, 0]), null, env)).parts[0];
    expect(same.colors).toBeNull();
    near(same.tint, [0.5, 0.5, 0]);
    const mixed = (await parseGltf(colors([1, 0, 0, 0, 1, 0, 0, 0, 1]), null, env)).parts[0];
    near(mixed.colors!, [1 / 3, 1 / 3, 1 / 3]);
  });

  it('reads strips and fans', async () => {
    const quad = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
    const { bytes } = bytesOf(quad);
    const d = (mode: number) =>
      doc({}, {
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' }],
        bufferViews: [{ buffer: 0, byteLength: 48 }],
        buffers: [{ uri: b64(bytes), byteLength: 48 }],
      });
    const strip = (await parseGltf(d(5), null, env)).parts[0].positions;
    expect(Array.from(strip.subarray(9))).toEqual([1, 0, 0, 1, 1, 0, 0, 1, 0]);
    const fan = (await parseGltf(d(6), null, env)).parts[0].positions;
    expect(Array.from(fan.subarray(9))).toEqual([0, 0, 0, 0, 1, 0, 1, 1, 0]);
  });

  it('stops at a node graph that fans out and at instances past the limit', async () => {
    const nodes: { mesh?: number; children?: number[] }[] = Array.from({ length: 65 }, (_, i) => ({ children: [i + 1, i + 1] }));
    nodes.push({ mesh: 0 });
    const t0 = performance.now();
    await expect(parseGltf(doc({}, { nodes }), null, env)).rejects.toMatchObject({ code: 'tooBig' });
    expect(performance.now() - t0).toBeLessThan(2000);

    const big = doc({}, { nodes: [{ children: Array.from({ length: 200 }, () => 1) }, { mesh: 0 }] });
    big.accessors[0].count = 3_300_000;
    await expect(parseGltf(big, null, env)).rejects.toMatchObject({ code: 'tooBig' });
  });

  it('refuses counts and strides that are not whole numbers', async () => {
    const count = doc({});
    count.accessors[0].count = 2.5;
    await expect(parseGltf(count, null, env)).rejects.toMatchObject({ code: 'broken' });
    const stride = doc({});
    (stride.bufferViews[0] as { byteStride?: number }).byteStride = 12.5;
    await expect(parseGltf(stride, null, env)).rejects.toMatchObject({ code: 'broken' });
    const offset = doc({});
    (offset.accessors[0] as { byteOffset?: number }).byteOffset = -4;
    await expect(parseGltf(offset, null, env)).rejects.toMatchObject({ code: 'broken' });
  });

  it('asks the decoders for Draco and meshopt data', async () => {
    const draco = doc({}, { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { KHR_draco_mesh_compression: { bufferView: 3, attributes: { POSITION: 7 } } } }] }] });
    await expect(parseGltf(draco, null, env)).rejects.toMatchObject({ code: 'decoder' });
    const calls: unknown[] = [];
    const codecs: Codecs = {
      draco: async () => (bytes, attributes) => {
        calls.push(bytes.length, attributes);
        return { indices: new Uint32Array([0, 2, 1]), attributes: { POSITION: POS } };
      },
      meshopt: async () => (count, stride, source, mode, filter) => {
        calls.push(count, stride, mode, filter);
        return source.slice(0, count * stride);
      },
    };
    const out = await parseGltf(draco, null, { ...env, codecs });
    expect(calls).toEqual([4, { POSITION: { id: 7, componentType: 5126 } }]);
    expect(Array.from(out.parts[0].positions)).toEqual([0, 0, 0, 0, 2, 0, 1, 0, 0]);

    calls.length = 0;
    const squeezed = doc({});
    const view = squeezed.bufferViews[0] as Record<string, unknown>;
    view.extensions = { EXT_meshopt_compression: { buffer: 0, byteOffset: 0, byteLength: 36, byteStride: 12, count: 3, mode: 'ATTRIBUTES' } };
    view.buffer = 1;
    const plain = await parseGltf(squeezed, null, { ...env, codecs });
    expect(calls).toEqual([3, 12, 'ATTRIBUTES', 'NONE']);
    expect(Array.from(plain.parts[0].positions)).toEqual(Array.from(POS));
    const failing: Codecs = { ...codecs, meshopt: async () => () => { throw new Error('version'); } };
    await expect(parseGltf(squeezed, null, { ...env, codecs: failing })).rejects.toMatchObject({ code: 'compressed' });
    const offline: Codecs = { ...codecs, draco: () => Promise.reject(new Error('fetch')) };
    await expect(parseGltf(draco, null, { ...env, codecs: offline })).rejects.toMatchObject({ code: 'decoder' });
  });
});
