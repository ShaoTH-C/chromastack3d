import { srgbToLinear } from '../color/conversion';
import { WHITE, type Part } from './atlas';
import { MAX_TRIANGLES, MeshLoadError } from './loadModel';

interface Property {
  name: string;
  type: string;
  count: string | null;
}
interface Element {
  name: string;
  count: number;
  properties: Property[];
}

const SIZE: Record<string, number> = { char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };

function reader(dv: DataView, little: boolean) {
  return (type: string, at: number): number => {
    switch (type) {
      case 'char': case 'int8': return dv.getInt8(at);
      case 'uchar': case 'uint8': return dv.getUint8(at);
      case 'short': case 'int16': return dv.getInt16(at, little);
      case 'ushort': case 'uint16': return dv.getUint16(at, little);
      case 'int': case 'int32': return dv.getInt32(at, little);
      case 'uint': case 'uint32': return dv.getUint32(at, little);
      case 'double': case 'float64': return dv.getFloat64(at, little);
      default: return dv.getFloat32(at, little);
    }
  };
}

export function parsePly(bytes: Uint8Array): Part {
  const marker = 'end_header';
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
  const stop = head.indexOf(marker);
  if (!head.startsWith('ply') || stop < 0) throw new MeshLoadError('broken');
  const bodyAt = head.indexOf('\n', stop) + 1;
  let format = 'ascii';
  const elements: Element[] = [];
  for (const raw of head.slice(0, stop).split('\n')) {
    const w = raw.trim().split(/\s+/);
    if (w[0] === 'format') format = w[1];
    else if (w[0] === 'element') elements.push({ name: w[1], count: +w[2] || 0, properties: [] });
    else if (w[0] === 'property' && elements.length > 0) {
      const list = w[1] === 'list';
      elements[elements.length - 1].properties.push({ name: w[w.length - 1], type: list ? w[3] : w[1], count: list ? w[2] : null });
    }
  }
  const vertex = elements.find((e) => e.name === 'vertex');
  const face = elements.find((e) => e.name === 'face');
  if (!vertex || !face || face.count === 0) throw new MeshLoadError('empty');
  if (face.count > MAX_TRIANGLES * 2) throw new MeshLoadError('tooBig');

  const slot = (names: string[]) => vertex.properties.findIndex((p) => names.includes(p.name));
  const xyz = [slot(['x']), slot(['y']), slot(['z'])];
  const rgb = [slot(['red', 'diffuse_red', 'r']), slot(['green', 'diffuse_green', 'g']), slot(['blue', 'diffuse_blue', 'b'])];
  if (xyz.some((i) => i < 0)) throw new MeshLoadError('broken');
  const colored = rgb.every((i) => i >= 0);
  const bytesColor = colored && SIZE[vertex.properties[rgb[0]].type] === 1;
  const points = new Float32Array(vertex.count * 3);
  const tones = colored ? new Float32Array(vertex.count * 3) : null;
  const corners: number[] = [];
  const store = (v: number, values: number[]) => {
    for (let k = 0; k < 3; k++) {
      points[v * 3 + k] = values[xyz[k]];
      if (tones) tones[v * 3 + k] = srgbToLinear(bytesColor ? values[rgb[k]] / 255 : values[rgb[k]]);
    }
  };
  const fan = (ring: number[]) => {
    for (let k = 1; k + 1 < ring.length; k++) corners.push(ring[0], ring[k], ring[k + 1]);
  };

  if (format === 'ascii') {
    const lines = new TextDecoder().decode(bytes.subarray(bodyAt)).split('\n');
    let line = 0;
    for (const el of elements) {
      for (let i = 0; i < el.count; i++) {
        const w = (lines[line++] ?? '').trim().split(/\s+/).map(Number);
        if (el === vertex) store(i, w);
        else if (el === face) fan(w.slice(1, 1 + w[0]));
      }
    }
  } else {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const get = reader(dv, format !== 'binary_big_endian');
    let at = bodyAt;
    const values: number[] = [];
    try {
      for (const el of elements) {
        for (let i = 0; i < el.count; i++) {
          el.properties.forEach((p, j) => {
            if (!p.count) {
              values[j] = get(p.type, at);
              at += SIZE[p.type] ?? 4;
              return;
            }
            const n = get(p.count, at);
            at += SIZE[p.count] ?? 1;
            const ring: number[] = [];
            for (let k = 0; k < n; k++, at += SIZE[p.type] ?? 4) ring.push(get(p.type, at));
            if (el === face && /^vertex_ind/.test(p.name)) fan(ring);
          });
          if (el === vertex) store(i, values);
        }
      }
    } catch {
      throw new MeshLoadError('broken');
    }
  }

  const tris = corners.length / 3;
  if (tris === 0) throw new MeshLoadError('empty');
  const positions = new Float32Array(tris * 9);
  const colors = tones ? new Float32Array(tris * 3) : null;
  for (let c = 0; c < corners.length; c++) {
    const v = corners[c];
    if (!(v >= 0 && v < vertex.count)) throw new MeshLoadError('broken');
    positions.set(points.subarray(v * 3, v * 3 + 3), c * 3);
    if (colors && tones) for (let k = 0; k < 3; k++) colors[Math.floor(c / 3) * 3 + k] += tones[v * 3 + k] / 3;
  }
  return { positions, uv: null, image: null, tint: WHITE, colors };
}
