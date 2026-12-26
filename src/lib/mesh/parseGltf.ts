import { WHITE, type Part } from './atlas';
import type { MeshNotice, MeshTexture } from './contract';
import { MAX_TRIANGLES, MeshLoadError } from './loadModel';

export type ImageDecoder = (bytes: Uint8Array, mime: string) => Promise<MeshTexture>;

export type DracoDecode = (
  bytes: Uint8Array,
  attributes: Record<string, { id: number; componentType: number }>,
) => { indices: Uint32Array; attributes: Record<string, ArrayLike<number>> };

export type MeshoptDecode = (count: number, stride: number, source: Uint8Array, mode: string, filter: string) => Uint8Array;

export interface Codecs {
  draco: () => Promise<DracoDecode>;
  meshopt: () => Promise<MeshoptDecode>;
}

export interface GltfEnv {
  decode: ImageDecoder;
  file?: (uri: string) => Uint8Array | undefined;
  codecs?: Codecs;
}

export interface ParsedModel {
  parts: Part[];
  notices: MeshNotice[];
}

interface Accessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  sparse?: {
    count: number;
    indices: { bufferView: number; byteOffset?: number; componentType: number };
    values: { bufferView: number; byteOffset?: number };
  };
}
interface Meshopt {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride: number;
  count: number;
  mode: string;
  filter?: string;
}
interface TextureInfo {
  index: number;
  texCoord?: number;
  extensions?: { KHR_texture_transform?: { offset?: number[]; rotation?: number; scale?: number[]; texCoord?: number } };
}
interface Primitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
  extensions?: { KHR_draco_mesh_compression?: { bufferView: number; attributes: Record<string, number> } };
}
interface Gltf {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: {
    children?: number[];
    mesh?: number;
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
  }[];
  meshes?: { primitives: Primitive[] }[];
  accessors?: Accessor[];
  bufferViews?: {
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    byteStride?: number;
    extensions?: { EXT_meshopt_compression?: Meshopt; KHR_meshopt_compression?: Meshopt };
  }[];
  buffers?: { uri?: string; byteLength: number }[];
  materials?: {
    pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: TextureInfo };
    extensions?: { KHR_materials_pbrSpecularGlossiness?: { diffuseFactor?: number[]; diffuseTexture?: TextureInfo } };
  }[];
  textures?: { source?: number; extensions?: Record<string, { source?: number } | undefined> }[];
  images?: { bufferView?: number; mimeType?: string; uri?: string }[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
// children may be shared, so a small file can ask for 2^64 visits
const MAX_VISITS = 50_000;
const whole = (n: number | undefined) => n === undefined || (Number.isInteger(n) && n >= 0);
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', ktx2: 'image/ktx2' };

// column-major, like glTF
function multiply(a: number[], b: number[]): number[] {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    }
  }
  return o;
}

function localMatrix(n: NonNullable<Gltf['nodes']>[number]): number[] {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

export function dataUri(uri: string): Uint8Array | null {
  const m = /^data:([^;,]*)(;base64)?,/i.exec(uri.slice(0, 200));
  if (!m) return null;
  const body = uri.slice(m[0].length);
  if (!m[2]) return new TextEncoder().encode(decodeURIComponent(body));
  const text = atob(body);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

const baseName = (uri: string) => {
  try {
    return decodeURIComponent(uri).split(/[\\/]/).pop() ?? uri;
  } catch {
    return uri.split(/[\\/]/).pop() ?? uri;
  }
};

interface Column {
  count: number;
  size: number;
  get: (i: number, c: number) => number;
}

function column(bytes: Uint8Array, offset: number, stride: number, count: number, size: number, type: number, norm: boolean): Column {
  const width = BYTES[type] ?? 1;
  if (count > 0 && offset + (count - 1) * stride + size * width > bytes.byteLength) throw new MeshLoadError('broken');
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const get = (i: number, c: number) => {
    const at = offset + i * stride + c * width;
    switch (type) {
      case 5126: return d.getFloat32(at, true);
      case 5125: return d.getUint32(at, true);
      case 5123: return norm ? d.getUint16(at, true) / 65535 : d.getUint16(at, true);
      case 5122: return norm ? Math.max(-1, d.getInt16(at, true) / 32767) : d.getInt16(at, true);
      case 5121: return norm ? d.getUint8(at) / 255 : d.getUint8(at);
      default: return norm ? Math.max(-1, d.getInt8(at) / 127) : d.getInt8(at);
    }
  };
  return { count, size, get };
}

function scaled(a: ArrayLike<number>, size: number, type: number, norm: boolean): Column {
  const k = !norm || type === 5126 ? 1 : type === 5123 ? 1 / 65535 : type === 5122 ? 1 / 32767 : type === 5121 ? 1 / 255 : 1 / 127;
  if (k === 1) return { count: a.length / size, size, get: (i, c) => a[i * size + c] };
  return { count: a.length / size, size, get: (i, c) => Math.max(-1, a[i * size + c] * k) };
}

function mimeOf(bytes: Uint8Array, declared: string | undefined, uri: string | undefined): string {
  if (bytes[0] === 0xab && bytes[1] === 0x4b && bytes[2] === 0x54 && bytes[3] === 0x58) return 'image/ktx2';
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return 'image/webp';
  return declared ?? MIME[uri?.toLowerCase().split('.').pop() ?? ''] ?? 'image/png';
}

export function splitGlb(buf: ArrayBuffer): { json: unknown; bin: Uint8Array | null } {
  const dv = new DataView(buf);
  if (buf.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new MeshLoadError('broken');
  let json: unknown = null;
  let bin: Uint8Array | null = null;
  for (let off = 12; off + 8 <= buf.byteLength; ) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const body = new Uint8Array(buf, off + 8, Math.min(len, buf.byteLength - off - 8));
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
    else if (type === 0x004e4942 && !bin) bin = body;
    off += 8 + len;
  }
  if (!json) throw new MeshLoadError('broken');
  return { json, bin };
}

export async function parseGlb(buf: ArrayBuffer, env: GltfEnv): Promise<ParsedModel> {
  const { json, bin } = splitGlb(buf);
  return parseGltf(json, bin, env);
}

export async function parseGltf(json: unknown, bin: Uint8Array | null, env: GltfEnv): Promise<ParsedModel> {
  const g = json as Gltf;
  if (!g || typeof g !== 'object') throw new MeshLoadError('broken');
  const notices: MeshNotice[] = [];
  const note = (key: string, name?: string) => {
    if (!notices.some((n) => n.key === key)) notices.push({ key, name });
  };

  const buffers = new Map<number, Uint8Array>();
  const buffer = (i: number): Uint8Array => {
    let b = buffers.get(i);
    if (b) return b;
    const uri = g.buffers?.[i]?.uri;
    if (uri === undefined) {
      if (i !== 0 || !bin) throw new MeshLoadError('broken');
      b = bin;
    } else {
      const found = dataUri(uri) ?? env.file?.(uri);
      if (!found) throw new MeshLoadError('missing', baseName(uri));
      b = found;
    }
    buffers.set(i, b);
    return b;
  };

  const views = g.bufferViews ?? [];
  const packedView = (i: number) => views[i]?.extensions?.EXT_meshopt_compression ?? views[i]?.extensions?.KHR_meshopt_compression;
  const prims = (g.meshes ?? []).flatMap((m) => m.primitives ?? []);
  const needDraco = prims.some((p) => p.extensions?.KHR_draco_mesh_compression);
  const needMeshopt = views.some((_, i) => packedView(i));
  if ((needDraco || needMeshopt) && !env.codecs) throw new MeshLoadError('decoder');
  let draco: DracoDecode | null = null;
  let meshopt: MeshoptDecode | null = null;
  try {
    if (needDraco && env.codecs) draco = await env.codecs.draco();
    if (needMeshopt && env.codecs) meshopt = await env.codecs.meshopt();
  } catch {
    throw new MeshLoadError('decoder');
  }

  const unpacked = new Map<number, Uint8Array>();
  const viewBytes = (i: number): Uint8Array => {
    const view = views[i];
    if (!view) throw new MeshLoadError('broken');
    const ext = packedView(i);
    if (!ext || !meshopt) {
      const b = buffer(view.buffer);
      return b.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    }
    let out = unpacked.get(i);
    if (!out) {
      const src = buffer(ext.buffer);
      const from = ext.byteOffset ?? 0;
      try {
        out = meshopt(ext.count, ext.byteStride, src.subarray(from, from + ext.byteLength), ext.mode, ext.filter ?? 'NONE');
      } catch {
        // The bundled decoder is older than the KHR flavour
        throw new MeshLoadError('compressed');
      }
      unpacked.set(i, out);
    }
    return out;
  };

  const read = (index: number): Column => {
    const a = g.accessors?.[index];
    const stride = a?.bufferView === undefined ? undefined : views[a.bufferView]?.byteStride;
    if (!a || !whole(a.count) || a.count === undefined || !whole(a.byteOffset) || !whole(stride)) throw new MeshLoadError('broken');
    const size = COMPONENTS[a.type] ?? 1;
    const width = BYTES[a.componentType] ?? 1;
    const norm = !!a.normalized;
    let base: Column;
    if (a.bufferView === undefined) base = { count: a.count, size, get: () => 0 };
    else base = column(viewBytes(a.bufferView), a.byteOffset ?? 0, views[a.bufferView]?.byteStride || size * width, a.count, size, a.componentType, norm);
    if (!a.sparse) return base;
    const values = new Float64Array(a.count * size);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) values[i * size + c] = base.get(i, c);
    const { indices: si, values: sv, count } = a.sparse;
    const at = column(viewBytes(si.bufferView), si.byteOffset ?? 0, BYTES[si.componentType] ?? 1, count, 1, si.componentType, false);
    const to = column(viewBytes(sv.bufferView), sv.byteOffset ?? 0, size * width, count, size, a.componentType, norm);
    for (let k = 0; k < count; k++) {
      const i = at.get(k, 0);
      if (i >= a.count) throw new MeshLoadError('broken');
      for (let c = 0; c < size; c++) values[i * size + c] = to.get(k, c);
    }
    return { count: a.count, size, get: (i, c) => values[i * size + c] };
  };

  const images = new Map<number, MeshTexture | null>();
  const image = async (index: number): Promise<MeshTexture | null> => {
    const cached = images.get(index);
    if (cached !== undefined) return cached;
    const img = g.images?.[index];
    let tex: MeshTexture | null = null;
    let bytes: Uint8Array | undefined;
    if (img?.bufferView !== undefined) bytes = viewBytes(img.bufferView);
    else if (img?.uri !== undefined) bytes = dataUri(img.uri) ?? env.file?.(img.uri);
    if (!bytes) {
      if (img?.uri === undefined) note('mesh.notice.picture');
      else note('mesh.notice.texture', baseName(img.uri));
    } else {
      const mime = mimeOf(bytes, img?.mimeType, img?.uri);
      if (mime === 'image/ktx2') note('mesh.notice.ktx2');
      else {
        try {
          tex = await env.decode(bytes, mime);
        } catch {
          note('mesh.notice.picture');
        }
      }
    }
    images.set(index, tex);
    return tex;
  };

  interface Surface {
    info: TextureInfo | undefined;
    factor: number[];
  }
  const surface = (index: number | undefined): Surface => {
    const mat = index === undefined ? undefined : g.materials?.[index];
    const pbr = mat?.pbrMetallicRoughness;
    const spec = mat?.extensions?.KHR_materials_pbrSpecularGlossiness;
    return {
      info: pbr?.baseColorTexture ?? spec?.diffuseTexture,
      factor: pbr?.baseColorFactor ?? spec?.diffuseFactor ?? [1, 1, 1, 1],
    };
  };
  const sourceOf = (info: TextureInfo): number | undefined => {
    const t = g.textures?.[info.index];
    const ext = t?.extensions;
    return ext?.EXT_texture_webp?.source ?? t?.source ?? ext?.EXT_texture_avif?.source ?? ext?.KHR_texture_basisu?.source;
  };

  const parts: Part[] = [];
  let visits = 0;
  let budget = MAX_TRIANGLES;
  const visit = async (index: number, parent: number[], depth: number) => {
    const node = g.nodes?.[index];
    if (!node || depth > 64) return;
    if (++visits > MAX_VISITS) throw new MeshLoadError('tooBig');
    const m = multiply(parent, localMatrix(node));
    for (const p of (node.mesh === undefined ? undefined : g.meshes?.[node.mesh])?.primitives ?? []) {
      const mode = p.mode ?? 4;
      if (mode < 4 || mode > 6 || p.attributes?.POSITION === undefined) continue;
      // count before anything is read, once per instance
      const drawn = g.accessors?.[p.indices ?? p.attributes.POSITION]?.count ?? 0;
      budget -= mode === 4 ? Math.floor(drawn / 3) : Math.max(0, drawn - 2);
      if (!(budget >= 0)) throw new MeshLoadError('tooBig');
      const { info, factor } = surface(p.material);
      const set = info ? `TEXCOORD_${info.extensions?.KHR_texture_transform?.texCoord ?? info.texCoord ?? 0}` : 'TEXCOORD_0';

      let pos: Column;
      let tex: Column | null = null;
      let col: Column | null = null;
      let idx: Column | null = null;
      const packed = p.extensions?.KHR_draco_mesh_compression;
      if (packed && draco) {
        const want: Record<string, { id: number; componentType: number }> = {};
        const accessor = (name: string) => g.accessors?.[p.attributes[name]];
        for (const name of ['POSITION', set, 'COLOR_0']) {
          const a = accessor(name);
          if (a && packed.attributes[name] !== undefined) want[name] = { id: packed.attributes[name], componentType: a.componentType };
        }
        let out: ReturnType<DracoDecode>;
        try {
          out = draco(viewBytes(packed.bufferView), want);
        } catch {
          throw new MeshLoadError('broken');
        }
        const wrap = (name: string): Column | null => {
          const a = accessor(name);
          const data = out.attributes[name];
          return a && data ? scaled(data, COMPONENTS[a.type] ?? 1, a.componentType, !!a.normalized) : null;
        };
        const positions = wrap('POSITION');
        if (!positions) throw new MeshLoadError('broken');
        pos = positions;
        tex = wrap(set);
        col = wrap('COLOR_0');
        idx = { count: out.indices.length, size: 1, get: (i) => out.indices[i] };
      } else {
        pos = read(p.attributes.POSITION);
        tex = p.attributes[set] === undefined ? null : read(p.attributes[set]);
        col = p.attributes.COLOR_0 === undefined ? null : read(p.attributes.COLOR_0);
        idx = p.indices === undefined ? null : read(p.indices);
      }

      const corners = idx ? idx.count : pos.count;
      const tris = mode === 4 ? Math.floor(corners / 3) : Math.max(0, corners - 2);
      const positions = new Float32Array(tris * 9);
      const uv = tex ? new Float32Array(tris * 6) : null;
      const colors = col ? new Float32Array(tris * 3) : null;
      const tf = info?.extensions?.KHR_texture_transform;
      const [ox, oy] = tf?.offset ?? [0, 0];
      const [sx, sy] = tf?.scale ?? [1, 1];
      const cos = Math.cos(tf?.rotation ?? 0);
      const sin = Math.sin(tf?.rotation ?? 0);
      let uniform = true;
      for (let t = 0; t < tris; t++) {
        for (let k = 0; k < 3; k++) {
          // strips flip every other triangle
          const c = mode === 4 ? t * 3 + k : mode === 6 ? (k === 0 ? 0 : t + k) : t + (t % 2 === 1 && k > 0 ? 3 - k : k);
          const v = idx ? idx.get(c, 0) : c;
          if (v >= pos.count) throw new MeshLoadError('broken');
          const x = pos.get(v, 0), y = pos.get(v, 1), z = pos.get(v, 2);
          const o = t * 9 + k * 3;
          positions[o] = m[0] * x + m[4] * y + m[8] * z + m[12];
          positions[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
          positions[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
          if (uv && tex) {
            const s = tex.get(v, 0) * sx, w = tex.get(v, 1) * sy;
            uv[t * 6 + k * 2] = cos * s + sin * w + ox;
            uv[t * 6 + k * 2 + 1] = -sin * s + cos * w + oy;
          }
          if (colors && col) {
            for (let ch = 0; ch < 3; ch++) {
              const value = col.get(v, ch);
              colors[t * 3 + ch] += value / 3;
              if (Math.abs(value - col.get(0, ch)) > 1 / 255) uniform = false;
            }
          }
        }
      }

      const source = info && uv ? sourceOf(info) : undefined;
      const picture = source === undefined ? null : await image(source);
      let tint: readonly [number, number, number] = [factor[0], factor[1], factor[2]];
      if (col && uniform && col.count > 0) tint = [tint[0] * col.get(0, 0), tint[1] * col.get(0, 1), tint[2] * col.get(0, 2)];
      if (tint.every((c) => c > 0.99)) tint = WHITE;
      parts.push({ positions, uv, image: picture, tint, colors: colors && !uniform && !picture ? colors : null });
    }
    for (const c of node.children ?? []) await visit(c, m, depth + 1);
  };
  const roots = g.scenes?.[g.scene ?? 0]?.nodes ?? (g.nodes ?? []).map((_, i) => i);
  for (const r of roots) await visit(r, IDENTITY, 0);
  if (parts.length === 0) throw new MeshLoadError('empty');
  return { parts, notices };
}
