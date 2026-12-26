import { srgbToLinear } from '../color/conversion';
import { WHITE, type Part } from './atlas';
import type { MeshNotice, MeshTexture } from './contract';
import { baseName, extension } from './files';
import { MAX_TRIANGLES, MeshLoadError } from './loadModel';
import type { ImageDecoder, ParsedModel } from './parseGltf';

export interface ObjEnv {
  decode: ImageDecoder;
  file: (ref: string) => Uint8Array | undefined;
  spareMtl?: () => Uint8Array | undefined;
}

class Grow {
  data = new Float32Array(1024);
  length = 0;
  push(a: number, b: number, c = 0, n = 3) {
    if (this.length + n > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    if (n === 3) this.data[this.length + 2] = c;
    this.length += n;
  }
  done(): Float32Array {
    return this.data.slice(0, this.length);
  }
}

interface Material {
  kd: [number, number, number] | null;
  map: string | null;
  scale: [number, number];
  offset: [number, number];
}

const OPTIONS: Record<string, number> = { '-blendu': 1, '-blendv': 1, '-cc': 1, '-clamp': 1, '-mm': 2, '-o': 3, '-s': 3, '-t': 3, '-texres': 1, '-bm': 1, '-boost': 1, '-imfchan': 1, '-type': 1 };

function mapOf(rest: string): Pick<Material, 'map' | 'scale' | 'offset'> {
  const tokens = rest.trim().split(/\s+/);
  const out = { map: null as string | null, scale: [1, 1] as [number, number], offset: [0, 0] as [number, number] };
  let i = 0;
  while (i < tokens.length && tokens[i] in OPTIONS) {
    const name = tokens[i++];
    const values: number[] = [];
    // "-s 1 1 2.png": the last token is the file
    while (values.length < OPTIONS[name] && i < tokens.length - 1 && (OPTIONS[name] === 1 || /^[-+]?(\d|\.\d)/.test(tokens[i]))) {
      values.push(parseFloat(tokens[i++]));
    }
    if (name === '-s' && values.length > 0) out.scale = [values[0] || 1, values[1] ?? values[0] ?? 1];
    if (name === '-o' && values.length > 0) out.offset = [values[0] || 0, values[1] || 0];
  }
  const file = tokens.slice(i).join(' ');
  out.map = file ? file.replace(/^"(.*)"$/, '$1') : null;
  return out;
}

export function parseMtl(text: string): Map<string, Material> {
  const out = new Map<string, Material>();
  let cur: Material | null = null;
  let ambient: Pick<Material, 'map' | 'scale' | 'offset'> | null = null;
  const close = () => {
    if (cur && !cur.map && ambient) Object.assign(cur, ambient);
    ambient = null;
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const space = line.search(/\s/);
    if (space < 0 || line[0] === '#') continue;
    const key = line.slice(0, space).toLowerCase();
    const rest = line.slice(space + 1).trim();
    if (key === 'newmtl') {
      close();
      cur = { kd: null, map: null, scale: [1, 1], offset: [0, 0] };
      out.set(rest, cur);
    } else if (!cur) continue;
    else if (key === 'kd') {
      const v = rest.split(/\s+/).map(Number);
      if (v.length >= 3 && v.every(Number.isFinite)) cur.kd = [v[0], v[1], v[2]];
    } else if (key === 'map_kd') Object.assign(cur, mapOf(rest));
    else if (key === 'map_ka') ambient = mapOf(rest);
  }
  close();
  return out;
}

interface Group {
  pos: Grow;
  uv: Grow;
  col: Grow;
  allUv: boolean;
  allColor: boolean;
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp', gif: 'image/gif' };

export async function parseObj(text: string, env?: ObjEnv): Promise<ParsedModel> {
  const v = new Grow();
  const vc = new Grow();
  const vt = new Grow();
  let colored = 0;
  let triangles = 0;
  const groups = new Map<string, Group>();
  const libs: string[] = [];
  let group: Group | null = null;
  const use = (name: string) => {
    group = groups.get(name) ?? null;
    if (!group) {
      group = { pos: new Grow(), uv: new Grow(), col: new Grow(), allUv: true, allColor: true };
      groups.set(name, group);
    }
    return group;
  };
  const corner = (g: Group, token: string) => {
    const slash = token.indexOf('/');
    let i = parseInt(token, 10);
    i = i < 0 ? v.length / 3 + i : i - 1;
    if (!(i >= 0 && i < v.length / 3)) throw new MeshLoadError('broken');
    g.pos.push(v.data[i * 3], v.data[i * 3 + 1], v.data[i * 3 + 2]);
    if (!Number.isNaN(vc.data[i * 3])) g.col.push(vc.data[i * 3], vc.data[i * 3 + 1], vc.data[i * 3 + 2]);
    else g.allColor = false;
    let j = slash < 0 ? NaN : parseInt(token.slice(slash + 1), 10);
    j = j < 0 ? vt.length / 2 + j : j - 1;
    if (j >= 0 && j < vt.length / 2) g.uv.push(vt.data[j * 2], vt.data[j * 2 + 1], 0, 2);
    else {
      g.allUv = false;
      g.uv.push(0, 0, 0, 2);
    }
  };

  for (let at = 0; at < text.length; ) {
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    const a = text.charCodeAt(at);
    const b = text.charCodeAt(at + 1);
    if (a === 118 && (b === 32 || b === 9)) {
      const p = text.slice(at + 2, end).trim().split(/\s+/);
      v.push(+p[0], +p[1], +p[2]);
      if (p.length >= 6) {
        vc.push(+p[3], +p[4], +p[5]);
        colored++;
      } else vc.push(NaN, NaN, NaN);
    } else if (a === 118 && b === 116) {
      const p = text.slice(at + 3, end).trim().split(/\s+/);
      vt.push(+p[0], +p[1] || 0, 0, 2);
    } else if (a === 102 && (b === 32 || b === 9)) {
      const p = text.slice(at + 2, end).trim().split(/\s+/);
      const g = group ?? use('');
      triangles += p.length - 2;
      if (triangles > MAX_TRIANGLES) throw new MeshLoadError('tooBig');
      for (let k = 1; k + 1 < p.length; k++) {
        corner(g, p[0]);
        corner(g, p[k]);
        corner(g, p[k + 1]);
      }
    } else if (a === 117 && text.startsWith('usemtl', at)) {
      use(text.slice(at + 6, end).trim());
    } else if (a === 109 && text.startsWith('mtllib', at)) {
      libs.push(text.slice(at + 6, end).trim());
    }
    at = end + 1;
  }
  if (groups.size === 0) throw new MeshLoadError('empty');

  const notices: MeshNotice[] = [];
  const materials = new Map<string, Material>();
  const named = [...groups.keys()].some((k) => k !== '');
  if (env && named) {
    const decoder = new TextDecoder();
    let found = false;
    for (const lib of libs) {
      const hit = env.file(lib);
      const files = hit ? [hit] : lib.split(/\s+/).map((n) => env.file(n));
      for (const f of files) {
        if (!f) continue;
        found = true;
        for (const [k, m] of parseMtl(decoder.decode(f))) materials.set(k, m);
      }
    }
    const spare = found ? undefined : env.spareMtl?.();
    if (spare) for (const [k, m] of parseMtl(decoder.decode(spare))) materials.set(k, m);
    else if (!found) notices.push({ key: 'mesh.notice.mtl', name: libs[0] ? baseName(libs[0]) : '.mtl' });
  }

  const pictures = new Map<string, MeshTexture | null>();
  const picture = async (ref: string): Promise<MeshTexture | null> => {
    const cached = pictures.get(ref);
    if (cached !== undefined) return cached;
    let tex: MeshTexture | null = null;
    const bytes = env?.file(ref);
    if (!bytes) {
      if (!notices.some((n) => n.key === 'mesh.notice.texture')) notices.push({ key: 'mesh.notice.texture', name: baseName(ref) });
    } else {
      try {
        tex = await (env as ObjEnv).decode(bytes, MIME[extension(ref)] ?? 'image/png');
      } catch {
        if (!notices.some((n) => n.key === 'mesh.notice.picture')) notices.push({ key: 'mesh.notice.picture' });
      }
    }
    pictures.set(ref, tex);
    return tex;
  };

  const parts: Part[] = [];
  for (const [name, g] of groups) {
    if (g.pos.length === 0) continue;
    const m = materials.get(name);
    const hasUv = g.allUv && vt.length > 0;
    const image = m?.map && hasUv ? await picture(m.map) : null;
    let uv: Float32Array | null = null;
    if (hasUv) {
      uv = g.uv.done();
      const [sx, sy] = m?.scale ?? [1, 1];
      const [ox, oy] = m?.offset ?? [0, 0];
      // OBJ has v = 0 at the bottom
      for (let i = 0; i < uv.length; i += 2) {
        uv[i] = uv[i] * sx + ox;
        uv[i + 1] = 1 - (uv[i + 1] * sy + oy);
      }
    }
    const tris = g.pos.length / 9;
    let colors: Float32Array | null = null;
    if (!image && g.allColor && colored > 0) {
      // 0..255 in some scanners' files
      const k = g.col.data.subarray(0, g.col.length).some((c) => c > 1.001) ? 1 / 255 : 1;
      colors = new Float32Array(tris * 3);
      for (let t = 0; t < tris; t++) {
        for (let c = 0; c < 3; c++) {
          colors[t * 3 + c] = srgbToLinear(((g.col.data[t * 9 + c] + g.col.data[t * 9 + 3 + c] + g.col.data[t * 9 + 6 + c]) / 3) * k);
        }
      }
    }
    // next to a picture Kd is just the exporter's default
    const kd = !m?.map && !colors && m?.kd ? m.kd : null;
    parts.push({
      positions: g.pos.done(),
      uv,
      image,
      tint: kd ? [srgbToLinear(kd[0]), srgbToLinear(kd[1]), srgbToLinear(kd[2])] : WHITE,
      colors,
    });
  }
  if (parts.length === 0) throw new MeshLoadError('empty');
  return { parts, notices };
}
