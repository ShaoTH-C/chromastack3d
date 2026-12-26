import { describe, it, expect } from 'vitest';
import { zipSync } from 'fflate';
import { assemble } from '../atlas';
import type { MeshTexture } from '../contract';
import { FileSet, type FileEntry } from '../files';
import { loadFiles, type LoadEnv } from '../loadSet';
import { parseMtl, parseObj } from '../parseObj';
import { parsePly } from '../parsePly';

const text = (s: string) => new TextEncoder().encode(s);
const picture: MeshTexture = { rgba: new Uint8ClampedArray([0, 0, 255, 255]), width: 1, height: 1 };
const env: LoadEnv = { decode: async () => picture };

const QUAD = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\n';
const MTL = 'newmtl skin\nKd 0.5 0.5 0.5\nmap_Kd -s 2 2 -o 0.5 0 -clamp on textures\\my skin.png\n\nnewmtl paint\nKd 1 0 0\nd 1\n';

describe('OBJ materials', () => {
  it('parses colours and picture names with options and spaces', () => {
    const m = parseMtl(MTL);
    expect(m.get('skin')).toEqual({ kd: [0.5, 0.5, 0.5], map: 'textures\\my skin.png', scale: [2, 2], offset: [0.5, 0] });
    expect(m.get('paint')).toMatchObject({ kd: [1, 0, 0], map: null });
    expect(parseMtl('newmtl a\nmap_Ka shade.jpg\nnewmtl b\nmap_Kd -bm 0.2 2.png').get('a')?.map).toBe('shade.jpg');
    expect(parseMtl('newmtl b\nmap_Kd -s 1 1 2.png').get('b')?.map).toBe('2.png');
  });

  it('gives each material its picture or its colour', async () => {
    const obj = `mtllib my model.mtl\n${QUAD}usemtl skin\nf 1/1 2/2 3/3\nusemtl paint\nf -4/-4 -2/-2 -1/-1\nusemtl skin\nf 1/1 3/3 4/4\n`;
    const asked: string[] = [];
    const { parts, notices } = await parseObj(obj, {
      decode: env.decode,
      file: (ref) => {
        asked.push(ref);
        return ref === 'my model.mtl' ? text(MTL) : ref.endsWith('my skin.png') ? new Uint8Array(4) : undefined;
      },
    });
    expect(asked).toEqual(['my model.mtl', 'textures\\my skin.png']);
    expect(notices).toEqual([]);
    expect(parts).toHaveLength(2);
    expect(parts[0].image).toBe(picture);
    expect(parts[0].positions).toHaveLength(18);
    expect(Array.from(parts[0].uv!.subarray(0, 6))).toEqual([0.5, 1, 2.5, 1, 2.5, -1]);
    expect(parts[1].image).toBeNull();
    expect(parts[1].tint).toEqual([1, 0, 0]);
    const raw = assemble(parts);
    expect(raw.packed).toBe(true);
  });

  it('says which file is missing and still loads the shape', async () => {
    const obj = `mtllib a.mtl\n${QUAD}usemtl skin\nf 1/1 2/2 3/3 4/4\n`;
    const none = await parseObj(obj, { decode: env.decode, file: () => undefined });
    expect(none.notices).toEqual([{ key: 'mesh.notice.mtl', name: 'a.mtl' }]);
    expect(none.parts[0].positions).toHaveLength(18);
    const noPicture = await parseObj(obj, { decode: env.decode, file: (ref) => (ref === 'a.mtl' ? text(MTL) : undefined) });
    expect(noPicture.notices).toEqual([{ key: 'mesh.notice.texture', name: 'my skin.png' }]);
    expect(assemble(noPicture.parts).texture).toBeNull();
    const spare = await parseObj(obj, { decode: env.decode, file: () => undefined, spareMtl: () => text('newmtl skin\nKd 0 1 0') });
    expect(spare.notices).toEqual([]);
    expect(spare.parts[0].tint).toEqual([0, 1, 0]);
  });

  it('stops reading once the model is past the triangle limit', async () => {
    const face = 'f 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22\n';
    const obj = `${'v 0 0 0\n'.repeat(22)}${face.repeat(50_001)}`;
    await expect(parseObj(obj)).rejects.toMatchObject({ code: 'tooBig' });
  });

  it('reads vertex colours given as bytes', async () => {
    const { parts } = await parseObj('v 0 0 0 255 0 0\nv 1 0 0 255 0 0\nv 0 1 0 255 0 0\nf 1 2 3');
    expect(Array.from(parts[0].colors!)).toEqual([1, 0, 0]);
  });
});

describe('PLY', () => {
  const HEAD = (format: string) =>
    `ply\nformat ${format} 1.0\ncomment made by hand\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n`;

  it('reads ASCII and binary files with vertex colours', () => {
    const ascii = parsePly(text(`${HEAD('ascii')}0 0 0 255 0 0\n1 0 0 255 0 0\n1 1 0 255 0 0\n0 1 0 255 0 0\n4 0 1 2 3\n`));
    expect(ascii.positions).toHaveLength(18);
    expect(Array.from(ascii.colors!)).toEqual([1, 0, 0, 1, 0, 0]);
    for (const little of [true, false]) {
      const head = text(HEAD(little ? 'binary_little_endian' : 'binary_big_endian'));
      const body = new DataView(new ArrayBuffer(4 * 15 + 1 + 16));
      [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]].forEach((v, i) => {
        v.forEach((c, k) => body.setFloat32(i * 15 + k * 4, c, little));
        body.setUint8(i * 15 + 14, 255);
      });
      body.setUint8(60, 4);
      [0, 1, 2, 3].forEach((v, k) => body.setInt32(61 + k * 4, v, little));
      const bytes = new Uint8Array(head.length + body.byteLength);
      bytes.set(head);
      bytes.set(new Uint8Array(body.buffer), head.length);
      const part = parsePly(bytes);
      expect(Array.from(part.positions)).toEqual(Array.from(ascii.positions));
      expect(Array.from(part.colors!)).toEqual([0, 0, 1, 0, 0, 1]);
    }
  });

  it('refuses a point cloud and a cut-off file', () => {
    expect(() => parsePly(text('ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n'))).toThrow('empty');
    expect(() => parsePly(text(HEAD('binary_little_endian')))).toThrow('broken');
    expect(() => parsePly(text('solid'))).toThrow('broken');
  });
});

describe('file sets', () => {
  it('finds a file by path, without case, or by name alone', () => {
    const e = (path: string): FileEntry => ({ path, bytes: new Uint8Array(1) });
    const set = new FileSet([e('pack/scene.gltf'), e('pack/Textures/Body Color.PNG'), e('pack/scene.bin')]);
    expect(set.find('textures/Body%20Color.png', 'pack/scene.gltf')?.path).toBe('pack/Textures/Body Color.PNG');
    expect(set.find('./scene.bin', 'pack/scene.gltf')?.path).toBe('pack/scene.bin');
    expect(set.find('C:\\Users\\me\\out\\body color.png', 'pack/scene.gltf')?.path).toBe('pack/Textures/Body Color.PNG');
    expect(set.find('../pack/scene.bin', 'pack/scene.gltf')?.path).toBe('pack/scene.bin');
    expect(set.find('other.bin', 'pack/scene.gltf')).toBeUndefined();
  });
});

function stl(z: number): Uint8Array {
  const out = new Uint8Array(84 + 100);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, 2, true);
  [[0, 0, 0, 1, 0, 0, 0, 0, z], [0, 0, 0, 0, 1, 0, 0, 0, z]].forEach((t, i) => t.forEach((v, j) => dv.setFloat32(84 + i * 50 + 12 + j * 4, v, true)));
  return out;
}

function gltfFolder(): Record<string, Uint8Array> {
  const bin = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 1]).buffer);
  const json = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ uri: 'textures/skin.png' }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' }],
    bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 24 }],
    buffers: [{ uri: 'scene.bin', byteLength: 60 }],
  };
  return { 'scene.gltf': text(JSON.stringify(json)), 'scene.bin': bin, 'textures/skin.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]) };
}

const one = (path: string, bytes: Uint8Array): FileEntry[] => [{ path, bytes }];
const code = (files: FileEntry[]) => loadFiles(files, env).then(() => 'ok', (e: { code: string }) => e.code);

describe('drops', () => {
  it('opens a zip as downloaded: glTF, its buffer and its pictures', async () => {
    const zip = zipSync({ 'license.txt': text('CC0'), '__MACOSX/._scene.gltf': text('x'), ...gltfFolder() });
    const { mesh, notices } = await loadFiles(one('Fox Statue.zip', zip), env);
    expect(mesh.texture).toBe(picture);
    expect(mesh.source).toEqual({ name: 'Fox Statue.zip', format: 'gltf', triangleCount: 1 });
    expect(mesh.unitMm).toBe(1000);
    expect(notices).toEqual([]);
  });

  it('opens the same files dropped together, in any order and folder', async () => {
    const f = gltfFolder();
    const files = [{ path: 'SKIN.png', bytes: f['textures/skin.png'] }, { path: 'scene.bin', bytes: f['scene.bin'] }, { path: 'scene.gltf', bytes: f['scene.gltf'] }];
    expect((await loadFiles(files, env)).mesh.texture).toBe(picture);
    await expect(loadFiles(files.slice(2), env)).rejects.toMatchObject({ code: 'missing', file: 'scene.bin' });
    const bare = await loadFiles(files.slice(1), env);
    expect(bare.mesh.texture).toBeNull();
    expect(bare.notices).toEqual([{ key: 'mesh.notice.texture', name: 'skin.png' }]);
  });

  it('picks the model that can carry colours, then the largest, and says which', async () => {
    const zip = zipSync({ 'a/print.stl': stl(3), 'a/low.obj': text('v 0 0 0\nv 1 0 0\nv 0 1 1\nf 1 2 3'), 'a/high.obj': text('v 0 0 0\nv 1 0 0\nv 0 7 1\nf 1 2 3\n# padding') });
    const { mesh, notices } = await loadFiles(one('pack.zip', zip), env);
    expect(mesh.source.format).toBe('obj');
    expect(mesh.size[2]).toBe(7);
    expect(notices).toEqual([{ key: 'mesh.notice.picked', name: 'high.obj' }]);
  });

  it('explains what it cannot open', async () => {
    expect(await code(one('a.zip', text('PK\u0003\u0004 not really')))).toBe('zip');
    expect(await code(one('a.zip', zipSync({ 'readme.txt': text('hi'), 'tex.png': new Uint8Array(8) })))).toBe('zipEmpty');
    expect(await code(one('part.step', text('ISO-10303-21;')))).toBe('cad');
    expect(await code(one('part.fbx', text('Kaydara')))).toBe('format');
    expect(await code(one('empty.glb', new Uint8Array(0)))).toBe('empty');
    expect(await code(one('plate.gcode.3mf', zipSync({ 'Metadata/plate_1.gcode': text('G1') })))).toBe('sliced');
    expect(await code(one('skin.png', new Uint8Array(8)))).toBe('format');
    expect(await code(one('a.glb', text('glTF but cut off')))).toBe('broken');
    expect(await code(one('a.gltf', text('{"asset":')))).toBe('broken');
  });

  it('refuses a zip with too many entries and a mesh with too many triangles', async () => {
    const many: Record<string, Uint8Array> = {};
    for (let i = 0; i < 5001; i++) many[`f${i}.txt`] = new Uint8Array(0);
    expect(await code(one('bomb.zip', zipSync(many, { level: 0 })))).toBe('zipBig');
    const big = new Uint8Array(84 + 2_000_000 * 50);
    new DataView(big.buffer).setUint32(80, 2_000_000, true);
    expect(await code(one('big.stl', big))).toBe('tooBig');
  });
});
