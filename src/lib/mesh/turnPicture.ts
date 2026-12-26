import type { MeshTexture, UnwrapMode } from './contract';

export function rollColumns(tex: MeshTexture, columns: number): MeshTexture {
  const { width, height, rgba } = tex;
  const shift = ((Math.round(columns) % width) + width) % width;
  if (shift === 0) return tex;
  const out = new Uint8ClampedArray(rgba.length);
  const row = width * 4;
  const cut = (width - shift) * 4;
  for (let y = 0; y < height; y++) {
    const o = y * row;
    out.set(rgba.subarray(o, o + cut), o + shift * 4);
    out.set(rgba.subarray(o + cut, o + row), o);
  }
  return { rgba: out, width, height };
}

// counter-clockwise seen from above
export function quarterTurns(tex: MeshTexture, turns: number): MeshTexture {
  const n = ((Math.round(turns) % 4) + 4) % 4;
  if (n === 0) return tex;
  const { width: w, height: h } = tex;
  const [width, height] = n % 2 ? [h, w] : [w, h];
  const from = new Uint32Array(tex.rgba.buffer, tex.rgba.byteOffset, w * h);
  const to = new Uint32Array(w * h);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = n === 1 ? w - 1 - y : n === 2 ? w - 1 - x : y;
      const sy = n === 1 ? x : n === 2 ? h - 1 - y : h - 1 - x;
      to[y * width + x] = from[sy * w + sx];
    }
  }
  return { rgba: new Uint8ClampedArray(to.buffer), width, height };
}

export function pictureTurn(mapping: UnwrapMode | 'uv', degrees: number): number {
  if (mapping === 'uv') return 0;
  const d = ((degrees % 360) + 360) % 360;
  return mapping === 'topDown' ? (Math.round(d / 90) % 4) * 90 : d;
}

export function turnPicture(tex: MeshTexture, mapping: UnwrapMode | 'uv', degrees: number): MeshTexture {
  const d = pictureTurn(mapping, degrees);
  if (d === 0) return tex;
  return mapping === 'topDown' ? quarterTurns(tex, d / 90) : rollColumns(tex, (d / 360) * tex.width);
}
