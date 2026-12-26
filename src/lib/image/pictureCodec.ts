// PNG by hand: a canvas premultiplies, half-transparent pixels come back changed

import { unzlibSync, zlibSync } from 'fflate';
import type { SourceImage } from './contract';

export interface PackedPicture {
  png: Uint8Array;
  name?: string;
  fileWidth?: number;
  fileHeight?: number;
}

export function packPicture(img: SourceImage): PackedPicture {
  const { rgba, width, height, ...rest } = img;
  return { ...rest, png: encodePng(rgba, width, height) };
}

export function unpackPicture(packed: PackedPicture): SourceImage {
  const { png, ...rest } = packed;
  return { ...rest, ...decodePng(png) };
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const RGBA_8BIT = [8, 6, 0, 0, 0];
const SUB = 1;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function join(parts: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function encodePng(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const row = width * 4;
  const lines = new Uint8Array((row + 1) * height);
  for (let y = 0; y < height; y++) {
    const from = y * row;
    const to = y * (row + 1) + 1;
    lines[to - 1] = SUB;
    for (let x = 0; x < row; x++) lines[to + x] = rgba[from + x] - (x < 4 ? 0 : rgba[from + x - 4]);
  }
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set(RGBA_8BIT, 8);
  return join([SIGNATURE, chunk('IHDR', head), chunk('IDAT', zlibSync(lines, { level: 3 })), chunk('IEND', new Uint8Array(0))]);
}

function decodePng(png: Uint8Array): Pick<SourceImage, 'rgba' | 'width' | 'height'> {
  const broken = () => new Error('Not a saved picture');
  if (!SIGNATURE.every((b, i) => png[i] === b)) throw broken();
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  const data: Uint8Array[] = [];
  for (let at = 8; at + 12 <= png.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      if (!RGBA_8BIT.every((b, i) => body[8 + i] === b)) throw broken();
    } else if (type === 'IDAT') data.push(body);
    at += 12 + length;
  }
  const row = width * 4;
  const lines = unzlibSync(join(data));
  if (row === 0 || lines.length !== (row + 1) * height) throw broken();
  const rgba = new Uint8ClampedArray(row * height);
  for (let y = 0; y < height; y++) {
    const from = y * (row + 1) + 1;
    const to = y * row;
    const filter = lines[from - 1];
    if (filter > SUB) throw broken();
    for (let x = 0; x < row; x++) {
      rgba[to + x] = filter === SUB && x >= 4 ? (lines[from + x] + rgba[to + x - 4]) & 255 : lines[from + x];
    }
  }
  return { rgba, width, height };
}
