import { MAX_TRIANGLES, MeshLoadError, type RawModel } from './loadModel';

// SolidWorks writes binary files that start with "solid", so size decides
function isBinary(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 84) return false;
  const count = new DataView(buf).getUint32(80, true);
  if (84 + count * 50 === buf.byteLength) return true;
  const head = new Uint8Array(buf, 0, 5);
  return String.fromCharCode(...head) !== 'solid';
}

function parseBinary(buf: ArrayBuffer): Float32Array {
  const dv = new DataView(buf);
  const count = dv.getUint32(80, true);
  if (84 + count * 50 > buf.byteLength) throw new MeshLoadError('broken');
  if (count > MAX_TRIANGLES) throw new MeshLoadError('tooBig');
  const out = new Float32Array(count * 9);
  for (let t = 0; t < count; t++) {
    const off = 84 + t * 50 + 12;
    for (let i = 0; i < 9; i++) out[t * 9 + i] = dv.getFloat32(off + i * 4, true);
  }
  return out;
}

function parseAscii(text: string): Float32Array {
  const num = '([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?)';
  const re = new RegExp(`vertex\\s+${num}\\s+${num}\\s+${num}`, 'gi');
  const out: number[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push(+m[1], +m[2], +m[3]);
    if (out.length > MAX_TRIANGLES * 9) throw new MeshLoadError('tooBig');
  }
  if (out.length === 0 || out.length % 9 !== 0) throw new MeshLoadError('broken');
  return new Float32Array(out);
}

export function parseStl(buf: ArrayBuffer): RawModel {
  const positions = isBinary(buf) ? parseBinary(buf) : parseAscii(new TextDecoder().decode(buf));
  if (positions.length === 0) throw new MeshLoadError('empty');
  return { positions, uv: null, texture: null };
}
