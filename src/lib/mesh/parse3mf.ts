// the XML can be 100 MB, so no DOM

import { srgbToLinear } from '../color/conversion';
import { WHITE, type Part } from './atlas';
import type { MeshNotice, MeshTexture } from './contract';
import { extension, FileSet, unzip } from './files';
import { MAX_TRIANGLES, MeshLoadError } from './loadModel';
import { splitPainted } from './paintTree';
import type { ImageDecoder } from './parseGltf';

type Matrix = number[];

interface Component {
  id: string;
  path: string | null;
  transform: Matrix | null;
}

interface MeshObject {
  id: string;
  type: string;
  pid: number;
  pindex: number;
  vertices: Float32Array;
  vertexCount: number;
  triangles: Uint32Array;
  triangleCount: number;
  // pid, p1, p2, p3 per triangle, -1 = not given
  props: Int32Array | null;
  paint: Map<number, string>;
  components: Component[];
  volumes: { first: number; last: number; extruder: number; solid: boolean }[];
}

type Resource =
  | { kind: 'colors'; rgb: number[] }
  | { kind: 'coords'; texture: number; uv: number[] }
  | { kind: 'texture'; path: string }
  | { kind: 'multi'; pids: number[]; rows: number[][] };

interface ModelFile {
  path: string;
  unit: string;
  objects: Map<string, MeshObject>;
  resources: Map<number, Resource>;
  items: Component[];
}

const UNITS: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const ENTITIES: Record<string, string> = { '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&apos;': "'" };

const latin = (bytes: Uint8Array, from: number, to: number) => {
  let s = '';
  for (let i = from; i < to; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(to, i + 8192)) as unknown as number[]);
  return s;
};

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = re.exec(tag); m; m = re.exec(tag)) {
    out[m[2]] = (m[3] ?? m[4]).replace(/&(quot|amp|lt|gt|apos);/g, (e) => ENTITIES[e]);
  }
  return out;
}

function matrixOf(text: string | undefined): Matrix | null {
  if (!text) return null;
  const m = text.trim().split(/\s+/).map(Number);
  return m.length === 12 && m.every(Number.isFinite) ? m : null;
}

// row vectors: a point goes through `a` first, then `b`
function chain(a: Matrix | null, b: Matrix | null): Matrix | null {
  if (!a) return b;
  if (!b) return a;
  const o = new Array<number>(12);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c] + (r === 3 ? b[9 + c] : 0);
    }
  }
  return o;
}

function colorOf(text: string | undefined): number {
  const m = /^#?([0-9a-f]{6})/i.exec(text?.trim() ?? '');
  return m ? parseInt(m[1], 16) : 0xcccccc;
}

function number(b: Uint8Array, from: number, to: number): number {
  let i = from;
  let sign = 1;
  if (b[i] === 45) {
    sign = -1;
    i++;
  } else if (b[i] === 43) i++;
  let v = 0;
  for (; i < to && b[i] >= 48 && b[i] <= 57; i++) v = v * 10 + (b[i] - 48);
  if (b[i] === 46) {
    let scale = 0.1;
    for (i++; i < to && b[i] >= 48 && b[i] <= 57; i++, scale /= 10) v += (b[i] - 48) * scale;
  }
  if (i < to && (b[i] === 101 || b[i] === 69)) return parseFloat(latin(b, from, to));
  return sign * v;
}

class Buf<T extends Uint32Array | Int32Array | Float32Array> {
  length = 0;
  constructor(public data: T) {}
  room(n: number) {
    if (this.length + n <= this.data.length) return;
    const next = new (this.data.constructor as new (n: number) => T)(Math.max(this.data.length * 2, this.length + n));
    next.set(this.data as never);
    this.data = next;
  }
}

function readModel(bytes: Uint8Array, path: string): ModelFile {
  const file: ModelFile = { path, unit: 'millimeter', objects: new Map(), resources: new Map(), items: [] };
  let object: MeshObject | null = null;
  let vertices = new Buf(new Float32Array(0));
  let triangles = new Buf(new Uint32Array(0));
  let props: Buf<Int32Array> | null = null;
  let group: Resource | null = null;
  const decoder = new TextDecoder();
  const end = bytes.length;

  for (let i = bytes.indexOf(60); i >= 0 && i < end; i = bytes.indexOf(60, i + 1)) {
    const close = bytes.indexOf(62, i);
    if (close < 0) break;
    const c1 = bytes[i + 1];
    // <vertex and <triangle, most of the file
    if (object && c1 === 118 && bytes[i + 2] === 101 && bytes[i + 7] <= 32) {
      vertices.room(3);
      const at = vertices.length;
      for (let p = i + 8; p < close; ) {
        const eq = bytes.indexOf(61, p);
        if (eq < 0 || eq > close) break;
        const q = bytes[eq + 1];
        const stop = bytes.indexOf(q, eq + 2);
        let name = eq - 1;
        while (bytes[name] <= 32) name--;
        const axis = bytes[name] - 120;
        if (axis >= 0 && axis < 3) vertices.data[at + axis] = number(bytes, eq + 2, stop);
        p = stop + 1;
      }
      vertices.length += 3;
      i = close;
      continue;
    }
    if (object && c1 === 116 && bytes[i + 2] === 114 && bytes[i + 9] <= 32) {
      triangles.room(3);
      const t = triangles.length / 3;
      for (let p = i + 10; p < close; ) {
        const eq = bytes.indexOf(61, p);
        if (eq < 0 || eq > close) break;
        const q = bytes[eq + 1];
        const stop = bytes.indexOf(q, eq + 2);
        let last = eq - 1;
        while (bytes[last] <= 32) last--;
        let first = last;
        while (bytes[first - 1] > 32) first--;
        const a = bytes[first];
        const digit = bytes[last] - 49;
        if (a === 118 && last === first + 1) triangles.data[t * 3 + digit] = number(bytes, eq + 2, stop);
        else if (a === 112 && last - first <= 2 && (bytes[first + 1] === 105 || last === first + 1)) {
          if (!props) props = new Buf(new Int32Array(0));
          if (props.length < (t + 1) * 4) {
            props.room((t + 1) * 4 - props.length);
            props.data.fill(-1, props.length, (t + 1) * 4);
            props.length = (t + 1) * 4;
          }
          props.data[t * 4 + (bytes[first + 1] === 105 ? 0 : digit + 1)] = number(bytes, eq + 2, stop);
        } else if (stop > eq + 2 && (bytes[last] === 114 || bytes[last] === 110) && last - first >= 10) {
          const name = latin(bytes, first, last + 1);
          if (name === 'paint_color' || name.endsWith('mmu_segmentation')) object.paint.set(t, latin(bytes, eq + 2, stop));
        }
        p = stop + 1;
      }
      triangles.length += 3;
      if (triangles.length / 3 > MAX_TRIANGLES * 4) throw new MeshLoadError('tooBig');
      i = close;
      continue;
    }
    if (c1 === 33 || c1 === 63) continue;

    const closing = c1 === 47;
    const text = decoder.decode(bytes.subarray(i + (closing ? 2 : 1), close));
    const name = (/^[^\s/>]+/.exec(text)?.[0] ?? '').replace(/^[^:]+:/, '');
    if (closing) {
      if (name === 'object' && object) {
        object.vertices = vertices.data;
        object.vertexCount = vertices.length / 3;
        object.triangles = triangles.data;
        object.triangleCount = triangles.length / 3;
        if (props) {
          props.room(object.triangleCount * 4 - props.length);
          props.data.fill(-1, props.length, object.triangleCount * 4);
          object.props = props.data;
        }
        object = null;
      } else if (name !== 'metadata') group = null;
      continue;
    }
    const a = attributes(text);
    switch (name) {
      case 'model':
        file.unit = a.unit ?? 'millimeter';
        break;
      case 'object':
        object = {
          id: a.id ?? '',
          type: a.type ?? 'model',
          pid: a.pid === undefined ? -1 : +a.pid,
          pindex: +(a.pindex ?? 0),
          vertices: new Float32Array(0),
          vertexCount: 0,
          triangles: new Uint32Array(0),
          triangleCount: 0,
          props: null,
          paint: new Map(),
          components: [],
          volumes: [],
        };
        file.objects.set(object.id, object);
        vertices = new Buf(new Float32Array(0));
        triangles = new Buf(new Uint32Array(0));
        props = null;
        break;
      case 'component':
        object?.components.push({ id: a.objectid ?? '', path: a.path ?? null, transform: matrixOf(a.transform) });
        break;
      case 'item':
        if (a.printable !== '0') file.items.push({ id: a.objectid ?? '', path: a.path ?? null, transform: matrixOf(a.transform) });
        break;
      case 'basematerials':
      case 'colorgroup':
        group = { kind: 'colors', rgb: [] };
        file.resources.set(+a.id, group);
        break;
      case 'base':
        if (group?.kind === 'colors') group.rgb.push(colorOf(a.displaycolor));
        break;
      case 'color':
        if (group?.kind === 'colors') group.rgb.push(colorOf(a.color));
        break;
      case 'texture2d':
        file.resources.set(+a.id, { kind: 'texture', path: a.path ?? '' });
        break;
      case 'texture2dgroup':
        group = { kind: 'coords', texture: +a.texid, uv: [] };
        file.resources.set(+a.id, group);
        break;
      case 'tex2coord':
        if (group?.kind === 'coords') group.uv.push(+a.u, +a.v);
        break;
      case 'multiproperties':
        group = { kind: 'multi', pids: (a.pids ?? '').trim().split(/\s+/).map(Number), rows: [] };
        file.resources.set(+a.id, group);
        break;
      case 'multi':
        if (group?.kind === 'multi') group.rows.push((a.pindices ?? '').trim().split(/\s+/).map(Number));
        break;
      default:
    }
  }
  return file;
}

interface Part3 {
  extruder: number;
  solid: boolean;
  modifier: boolean;
}

interface Settings {
  objects: Map<string, { extruder: number; parts: Map<string, Part3> }>;
  plate: Set<string> | null;
  plates: number;
  modifiers: boolean;
}

function readSettings(text: string): Settings {
  const out: Settings = { objects: new Map(), plate: null, plates: 0, modifiers: false };
  let object: { extruder: number; parts: Map<string, Part3> } | null = null;
  let part: Part3 | null = null;
  let plate: Set<string> | null = null;
  const re = /<(\/?)([\w:.-]+)([^>]*)>/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const name = m[2];
    if (m[1]) {
      if (name === 'part') part = null;
      else if (name === 'object') object = null;
      else if (name === 'plate') {
        if (plate && plate.size > 0) {
          out.plates++;
          out.plate ??= plate;
        }
        plate = null;
      }
      continue;
    }
    const a = attributes(m[3]);
    if (name === 'object') {
      object = { extruder: 1, parts: new Map() };
      out.objects.set(a.id ?? '', object);
    } else if (name === 'part' && object) {
      part = { extruder: 0, solid: (a.subtype ?? 'normal_part') === 'normal_part', modifier: a.subtype === 'modifier_part' };
      object.parts.set(a.id ?? '', part);
    } else if (name === 'plate') plate = new Set();
    else if (name === 'metadata') {
      if (a.key === 'extruder' && part) {
        part.extruder = +a.value || 0;
        if (part.modifier && part.extruder > 0) out.modifiers = true;
      }
      else if (a.key === 'extruder' && object) object.extruder = +a.value || 1;
      else if (a.key === 'object_id' && plate) plate.add(a.value);
    }
  }
  return out;
}

function readPrusaVolumes(text: string, objects: Map<string, MeshObject>): Map<string, number> {
  const extruders = new Map<string, number>();
  let object: MeshObject | undefined;
  let id = '';
  let volume: MeshObject['volumes'][number] | null = null;
  const re = /<(\/?)([\w:.-]+)([^>]*)>/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[1]) {
      if (m[2] === 'volume') volume = null;
      continue;
    }
    const a = attributes(m[3]);
    if (m[2] === 'object') {
      id = a.id ?? '';
      object = objects.get(id);
    } else if (m[2] === 'volume') {
      volume = { first: +a.firstid, last: +a.lastid, extruder: 0, solid: true };
      object?.volumes.push(volume);
    } else if (m[2] === 'metadata') {
      if (a.key === 'extruder' && volume) volume.extruder = +a.value || 0;
      else if (a.key === 'extruder' && a.type === 'object') extruders.set(id, +a.value || 1);
      else if (volume && ((a.key === 'volume_type' && a.value !== 'ModelPart') || (a.key === 'modifier' && a.value === '1'))) volume.solid = false;
    }
  }
  return extruders;
}

function filamentColors(set: FileSet): number[] | null {
  const decoder = new TextDecoder();
  const project = set.find('Metadata/project_settings.config');
  if (project) {
    try {
      const list = (JSON.parse(decoder.decode(project.bytes)) as { filament_colour?: unknown }).filament_colour;
      if (Array.isArray(list) && list.length > 0) return list.map((c) => colorOf(String(c)));
    } catch {
      // older Orca, not JSON
    }
  }
  const prusa = set.find('Metadata/Slic3r_PE.config');
  if (prusa) {
    const text = decoder.decode(prusa.bytes);
    const line = /^;?\s*extruder_colour\s*=\s*(.*#.*)$/m.exec(text) ?? /^;?\s*filament_colour\s*=\s*(.*#.*)$/m.exec(text);
    if (line) return line[1].split(';').map((c) => colorOf(c));
  }
  return null;
}

class Soup {
  positions = new Buf(new Float32Array(0));
  colors = new Buf(new Int32Array(0));
  uv = new Buf(new Float32Array(0));
  constructor(readonly withUv: boolean) {}
}

export async function parse3mf(bytes: Uint8Array, decode: ImageDecoder): Promise<{ parts: Part[]; notices: MeshNotice[]; unitMm: number }> {
  let sliced = false;
  const set = new FileSet(
    unzip(bytes, (path) => {
      if (/\.gcode$/i.test(path)) sliced = true;
      return /\.(model|config|rels)$/i.test(path) || (/\.(png|jpe?g|webp)$/i.test(path) && !/^\/?(Metadata|Auxiliaries)\//i.test(path));
    }),
  );
  const decoder = new TextDecoder();
  const rels = set.find('_rels/.rels');
  const target = rels ? /Target="([^"]+)"[^>]*Type="[^"]*3dmodel"|Type="[^"]*3dmodel"[^>]*Target="([^"]+)"/.exec(decoder.decode(rels.bytes)) : null;
  const root = (target && set.find((target[1] ?? target[2]).replace(/^\//, ''))) || set.find('3D/3dmodel.model') || set.entries.find((e) => extension(e.path) === 'model');
  if (!root) throw new MeshLoadError(sliced ? 'sliced' : 'broken');

  const files = new Map<string, ModelFile>();
  const model = (path: string): ModelFile | null => {
    const entry = set.find(path.replace(/^\//, ''));
    if (!entry) return null;
    let file = files.get(entry.path);
    if (!file) {
      file = readModel(entry.bytes, entry.path);
      files.set(entry.path, file);
    }
    return file;
  };
  const main = readModel(root.bytes, root.path);
  files.set(root.path, main);

  const notices: MeshNotice[] = [];
  const config = set.find('Metadata/model_settings.config');
  const settings = config ? readSettings(decoder.decode(config.bytes)) : null;
  const prusa = set.find('Metadata/Slic3r_PE_model.config');
  const prusaExtruders = prusa ? readPrusaVolumes(decoder.decode(prusa.bytes), main.objects) : null;
  const filaments = filamentColors(set);
  if (settings?.modifiers) notices.push({ key: 'mesh.notice.modifiers' });

  let items = main.items.length > 0 ? main.items : [...main.objects.values()].filter((o) => o.type === 'model').map((o) => ({ id: o.id, path: null, transform: null }));
  if (settings?.plate && settings.plates > 1) {
    const first = items.filter((i) => settings.plate?.has(i.id));
    if (first.length > 0 && first.length < items.length) {
      items = first;
      notices.push({ key: 'mesh.notice.plate' });
    }
  }

  const plain = new Soup(false);
  const pictured = new Map<string, Soup>();
  let triangleTotal = 0;
  let colored = false;
  const seen = new Set<number>();
  const split = new Map<MeshObject, ReturnType<typeof splitPainted>>();

  const emit = (o: MeshObject, file: ModelFile, m: Matrix | null, extruder: number, partSolid: boolean) => {
    if (!partSolid || o.triangleCount === 0) return;
    let mesh = split.get(o);
    if (!mesh) {
      mesh =
        o.paint.size > 0 && filaments
          ? splitPainted(o.vertices, o.vertexCount, o.triangles, o.triangleCount, o.paint)
          : { vertices: o.vertices, triangles: o.triangles.subarray(0, o.triangleCount * 3), state: new Uint16Array(0), source: new Uint32Array(0) };
      split.set(o, mesh);
    }
    const v = mesh.vertices;
    const count = mesh.triangles.length / 3;
    triangleTotal += count;
    if (triangleTotal > MAX_TRIANGLES * 2) throw new MeshLoadError('tooBig');
    const filament = (n: number) => (filaments ? filaments[Math.min(filaments.length, Math.max(1, n)) - 1] : -1);
    for (let t = 0; t < count; t++) {
      const src = mesh.source.length > 0 ? mesh.source[t] : t;
      let own = extruder;
      let solid = true;
      for (const vol of o.volumes) {
        if (src >= vol.first && src <= vol.last) {
          solid = vol.solid;
          if (vol.extruder > 0) own = vol.extruder;
        }
      }
      if (!solid) continue;
      let color = -1;
      let soup = plain;
      let coords: number[] | null = null;
      let ci = [0, 0, 0];
      const state = mesh.state.length > 0 ? mesh.state[t] : 0;
      if (state > 0) color = filament(state);
      else {
        let pid = o.props ? o.props[src * 4] : -1;
        let p = o.props ? [o.props[src * 4 + 1], o.props[src * 4 + 2], o.props[src * 4 + 3]] : [-1, -1, -1];
        if (pid < 0 && o.pid >= 0) {
          pid = o.pid;
          p = [o.pindex, o.pindex, o.pindex];
        }
        if (p[0] < 0) p[0] = 0;
        if (p[1] < 0) p[1] = p[0];
        if (p[2] < 0) p[2] = p[0];
        let res = pid < 0 ? undefined : file.resources.get(pid);
        if (res?.kind === 'multi') {
          const multi = res;
          const kinds = multi.pids.map((id) => file.resources.get(id)?.kind);
          const layer = kinds.includes('colors') ? kinds.indexOf('colors') : kinds.indexOf('coords');
          res = layer < 0 ? undefined : file.resources.get(multi.pids[layer]);
          p = p.map((i) => multi.rows[i]?.[layer] ?? 0);
        }
        if (res?.kind === 'colors') {
          const { rgb } = res;
          const c = p.map((i) => rgb[i] ?? 0xcccccc);
          color = c[0] === c[1] && c[1] === c[2] ? c[0] : -2;
          if (color === -2) {
            let r = 0, g = 0, b = 0;
            for (const x of c) {
              r += (x >> 16) & 255;
              g += (x >> 8) & 255;
              b += x & 255;
            }
            color = (Math.round(r / 3) << 16) | (Math.round(g / 3) << 8) | Math.round(b / 3);
          }
        } else if (res?.kind === 'coords') {
          const tex = file.resources.get(res.texture);
          if (tex?.kind === 'texture') {
            let s = pictured.get(tex.path);
            if (!s) {
              s = new Soup(true);
              pictured.set(tex.path, s);
            }
            soup = s;
            coords = res.uv;
            ci = p;
          }
        } else if (filaments) color = filament(own);
      }
      if (color >= 0) {
        colored = true;
        seen.add(color);
      }
      soup.positions.room(9);
      const out = soup.positions.data;
      for (let k = 0; k < 3; k++) {
        const i = mesh.triangles[t * 3 + k] * 3;
        const x = v[i], y = v[i + 1], z = v[i + 2];
        const at = soup.positions.length + k * 3;
        if (m) {
          out[at] = x * m[0] + y * m[3] + z * m[6] + m[9];
          out[at + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
          out[at + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
        } else {
          out[at] = x;
          out[at + 1] = y;
          out[at + 2] = z;
        }
      }
      soup.positions.length += 9;
      if (coords) {
        soup.uv.room(6);
        for (let k = 0; k < 3; k++) {
          // v runs upwards in 3MF
          soup.uv.data[soup.uv.length + k * 2] = coords[ci[k] * 2] ?? 0;
          soup.uv.data[soup.uv.length + k * 2 + 1] = 1 - (coords[ci[k] * 2 + 1] ?? 0);
        }
        soup.uv.length += 6;
      } else {
        soup.colors.room(1);
        soup.colors.data[soup.colors.length++] = color;
      }
    }
  };

  const place = (c: Component, from: ModelFile, parent: Matrix | null, top: string, depth: number) => {
    const file = c.path ? model(c.path) : from;
    const o = file?.objects.get(c.id);
    if (!file || !o || depth > 16 || o.type === 'support' || o.type === 'solidsupport' || o.type === 'surface') return;
    const m = chain(c.transform, parent);
    const owner = depth === 0 ? o.id : top;
    const cfg = settings?.objects.get(owner);
    const part = cfg?.parts.get(o.id);
    emit(o, file, m, (part?.extruder || cfg?.extruder) ?? prusaExtruders?.get(owner) ?? 1, part?.solid ?? true);
    for (const child of o.components) place(child, file, m, owner, depth + 1);
  };
  for (const item of items) place(item, main, null, item.id, 0);

  if (plain.positions.length === 0 && pictured.size === 0) throw new MeshLoadError(sliced ? 'sliced' : 'empty');

  const parts: Part[] = [];
  if (plain.positions.length > 0) {
    const tris = plain.positions.length / 9;
    let colors: Float32Array | null = null;
    // One filament for everything is just the slicer default
    if (colored && (seen.size > 1 || pictured.size > 0 || !filaments)) {
      colors = new Float32Array(tris * 3);
      for (let t = 0; t < tris; t++) {
        const c = plain.colors.data[t] < 0 ? 0xcccccc : plain.colors.data[t];
        colors[t * 3] = srgbToLinear(((c >> 16) & 255) / 255);
        colors[t * 3 + 1] = srgbToLinear(((c >> 8) & 255) / 255);
        colors[t * 3 + 2] = srgbToLinear((c & 255) / 255);
      }
    }
    parts.push({ positions: plain.positions.data.slice(0, plain.positions.length), uv: null, image: null, tint: WHITE, colors });
  }
  for (const [path, soup] of pictured) {
    const entry = set.find(path.replace(/^\//, ''));
    let image: MeshTexture | null = null;
    try {
      if (entry) image = await decode(entry.bytes, extension(path) === 'png' ? 'image/png' : 'image/jpeg');
    } catch {
      image = null;
    }
    if (!image && !notices.some((n) => n.key === 'mesh.notice.picture')) notices.push({ key: 'mesh.notice.picture' });
    parts.push({ positions: soup.positions.data.slice(0, soup.positions.length), uv: soup.uv.data.slice(0, soup.uv.length), image, tint: WHITE, colors: null });
  }
  return { parts, notices, unitMm: UNITS[main.unit] ?? 1 };
}
