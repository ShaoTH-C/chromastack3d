import { assemble } from './atlas';
import type { MeshData, MeshFormat, MeshNotice } from './contract';
import { baseName, extension, FileSet, isZip, unzip, type FileEntry } from './files';
import { finishMesh, formatOf, MAX_TRIANGLES, MeshLoadError, type RawModel } from './loadModel';
import { parseGlb, parseGltf, type Codecs, type ImageDecoder } from './parseGltf';
import { orientShells } from './orient';
import { parse3mf } from './parse3mf';
import { parseObj } from './parseObj';
import { parsePly } from './parsePly';
import { parseStl } from './parseStl';
import { weld } from './weld';

export interface LoadEnv {
  decode: ImageDecoder;
  codecs?: Codecs;
}

export interface Loaded {
  mesh: MeshData;
  notices: MeshNotice[];
}

const RANK: MeshFormat[] = ['glb', 'gltf', '3mf', 'obj', 'ply', 'stl'];
const SIDE_FILES = ['bin', 'mtl', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'avif', 'ktx2'];
const CAD = ['step', 'stp', 'iges', 'igs', 'sldprt', 'sldasm', 'f3d', 'x_t', 'ipt', 'catpart', 'brep', 'dwg', 'dxf'];

const hidden = (path: string) => /(^|\/)(__MACOSX\/|\._|\.DS_Store)/.test(path.replace(/\\/g, '/'));
const sliced = (path: string) => /\.gcode(\.3mf)?$/i.test(path);

function wanted(path: string): boolean {
  if (hidden(path)) return false;
  return formatOf(path) !== null || SIDE_FILES.includes(extension(path));
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
}

function weight(e: FileEntry, all: FileEntry[]): number {
  if (formatOf(e.path) !== 'gltf') return e.bytes.length;
  const dir = e.path.slice(0, e.path.length - baseName(e.path).length);
  return all.reduce((n, f) => n + (extension(f.path) === 'bin' && f.path.startsWith(dir) ? f.bytes.length : 0), e.bytes.length);
}

interface Parsed {
  raw: RawModel;
  notices: MeshNotice[];
  unitMm?: number;
}

async function parse(model: FileEntry, format: MeshFormat, set: FileSet, env: LoadEnv): Promise<Parsed> {
  const file = (ref: string) => set.find(ref, model.path)?.bytes;
  if (format === 'stl') return { raw: parseStl(toBuffer(model.bytes)), notices: [] };
  if (format === 'obj') {
    const mtls = set.entries.filter((e) => extension(e.path) === 'mtl');
    const p = await parseObj(new TextDecoder().decode(model.bytes), {
      decode: env.decode,
      file,
      spareMtl: () => (mtls.length === 1 ? mtls[0].bytes : undefined),
    });
    return { raw: assemble(p.parts), notices: p.notices };
  }
  if (format === 'glb' || format === 'gltf') {
    const gltfEnv = { decode: env.decode, codecs: env.codecs, file };
    let json: unknown;
    if (format === 'gltf') {
      try {
        json = JSON.parse(new TextDecoder().decode(model.bytes));
      } catch {
        throw new MeshLoadError('broken');
      }
    }
    const p = format === 'glb' ? await parseGlb(toBuffer(model.bytes), gltfEnv) : await parseGltf(json, null, gltfEnv);
    return { raw: assemble(p.parts), notices: p.notices };
  }
  if (format === 'ply') return { raw: assemble([parsePly(model.bytes)]), notices: [] };
  if (format === '3mf') {
    const p = await parse3mf(model.bytes, env.decode);
    return { raw: assemble(p.parts), notices: p.notices, unitMm: p.unitMm };
  }
  throw new MeshLoadError('format');
}

export async function loadFiles(input: FileEntry[], env: LoadEnv): Promise<Loaded> {
  const files: FileEntry[] = [];
  let zipName: string | null = null;
  for (const f of input) {
    if (extension(f.path) === 'zip' || (formatOf(f.path) === null && isZip(f.bytes))) {
      zipName ??= baseName(f.path);
      files.push(...unzip(f.bytes, wanted));
    } else files.push(f);
  }
  const models = files.filter((f) => formatOf(f.path) !== null && !hidden(f.path) && !sliced(f.path));
  if (models.length === 0) {
    if (files.some((f) => sliced(f.path)) || input.some((f) => sliced(f.path))) throw new MeshLoadError('sliced');
    if (zipName) throw new MeshLoadError('zipEmpty');
    if (input.some((f) => CAD.includes(extension(f.path)))) throw new MeshLoadError('cad');
    if (input.length > 0 && input.every((f) => f.bytes.length === 0)) throw new MeshLoadError('empty');
    throw new MeshLoadError('format');
  }

  const score = (f: FileEntry) => RANK.indexOf(formatOf(f.path) as MeshFormat);
  const best = Math.min(...models.map(score));
  const model = models.filter((f) => score(f) === best).reduce((a, b) => (weight(b, files) > weight(a, files) ? b : a));
  const format = formatOf(model.path) as MeshFormat;
  if (model.bytes.length === 0) throw new MeshLoadError('empty');

  let parsed: Parsed;
  try {
    parsed = await parse(model, format, new FileSet(files), env);
  } catch (e) {
    if (e instanceof MeshLoadError) throw e;
    throw new MeshLoadError('broken');
  }
  if (parsed.raw.positions.length / 9 > MAX_TRIANGLES) throw new MeshLoadError('tooBig');
  orientShells(parsed.raw);
  const mesh = finishMesh(parsed.raw, zipName ?? baseName(model.path), format, parsed.unitMm);
  mesh.openEdges = weld(mesh.positions).openEdges;
  const notices = [...parsed.notices];
  if (models.length > 1) notices.push({ key: 'mesh.notice.picked', name: baseName(model.path) });
  return { mesh, notices };
}
