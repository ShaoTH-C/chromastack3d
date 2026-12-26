import { describe, expect, it } from 'vitest';
import { packPicture, unpackPicture } from '../pictureCodec';

function picture(width: number, height: number) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    const x = (i / 4) % width;
    const y = Math.floor(i / 4 / width);
    rgba[i] = (x * 255) / width;
    rgba[i + 1] = (y * 255) / height;
    rgba[i + 2] = (x * 31 + y * 17) % 256;
    rgba[i + 3] = x < 4 ? x * 60 : 255;
  }
  return { rgba, width, height };
}

describe('saved pictures', () => {
  it('come back pixel for pixel, half-transparent ones too', () => {
    const img = { ...picture(64, 48), name: 'lake.png', fileWidth: 4000, fileHeight: 3000 };
    const back = unpackPicture(packPicture(img));
    expect(back).toEqual(img);
    expect(back.rgba).toBeInstanceOf(Uint8ClampedArray);
  });

  it('are a PNG and smaller than the pixels', () => {
    const img = picture(256, 256);
    const { png } = packPicture(img);
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(String.fromCharCode(...png.subarray(12, 16))).toBe('IHDR');
    expect(png.length).toBeLessThan(img.rgba.length / 2);
  });

  it('keeps a single row and a single column', () => {
    for (const [w, h] of [
      [1, 1],
      [7, 1],
      [1, 7],
    ]) {
      const img = picture(w, h);
      expect(unpackPicture(packPicture(img))).toEqual(img);
    }
  });

  it('turns down bytes that are no picture of ours', () => {
    const { png } = packPicture(picture(4, 4));
    expect(() => unpackPicture({ png: new Uint8Array(40) })).toThrow();
    expect(() => unpackPicture({ png: png.subarray(0, 30) })).toThrow();
  });
});
