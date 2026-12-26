import { describe, expect, it } from 'vitest';
import { texelLookup } from '../colorMap';
import type { MeshTexture, UnwrapMode } from '../contract';
import { pictureTurn, quarterTurns, rollColumns, turnPicture } from '../turnPicture';

function picture(width: number, height: number): MeshTexture {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) rgba.set([i, i, i, 255], i * 4);
  return { rgba, width, height };
}

const levels = (t: MeshTexture) => Array.from({ length: t.width * t.height }, (_, i) => t.rgba[i * 4]);

function seen(tex: MeshTexture, wrap: UnwrapMode, x: number, y: number, z: number): number {
  const at = texelLookup(new Float32Array(9), [2, 2, 2], { uv: null, wrap }, tex.width, tex.height);
  return tex.rgba[at(0, x, y, z) * 4];
}

describe('rollColumns', () => {
  it('moves every row to the right and wraps', () => {
    const tex = picture(4, 2);
    expect(levels(rollColumns(tex, 1))).toEqual([3, 0, 1, 2, 7, 4, 5, 6]);
    expect(levels(rollColumns(tex, -1))).toEqual([1, 2, 3, 0, 5, 6, 7, 4]);
    expect(levels(rollColumns(tex, 6))).toEqual(levels(rollColumns(tex, 2)));
  });

  it('hands the same picture back for a full turn', () => {
    const tex = picture(4, 2);
    expect(rollColumns(tex, 0)).toBe(tex);
    expect(rollColumns(tex, 4)).toBe(tex);
  });
});

describe('quarterTurns', () => {
  it('turns counter-clockwise', () => {
    const once = quarterTurns(picture(3, 2), 1);
    expect([once.width, once.height]).toEqual([2, 3]);
    expect(levels(once)).toEqual([2, 5, 1, 4, 0, 3]);
    expect(levels(quarterTurns(picture(3, 2), 2))).toEqual([5, 4, 3, 2, 1, 0]);
  });

  it('is back after four', () => {
    const tex = picture(3, 2);
    expect(quarterTurns(tex, 4)).toBe(tex);
    expect(levels(quarterTurns(quarterTurns(tex, 3), 1))).toEqual(levels(tex));
  });
});

describe('turnPicture', () => {
  it('moves a wrapped picture to the right as seen from the front', () => {
    const tex = picture(8, 1);
    const front = seen(tex, 'cylindrical', 0, -1, 1);
    expect(front).toBe(4);
    const turned = turnPicture(tex, 'cylindrical', 90);
    expect(seen(turned, 'cylindrical', 1, 0, 1)).toBe(front);
    expect(seen(turned, 'cylindrical', 0, -1, 1)).toBe(2);
    expect(levels(turnPicture(tex, 'spherical', 90))).toEqual(levels(turned));
  });

  it('turns a top-down picture the same way round', () => {
    const tex = picture(2, 1);
    expect(seen(tex, 'topDown', 0.8, 0, 2)).toBe(1);
    const turned = turnPicture(tex, 'topDown', 90);
    expect(seen(turned, 'topDown', 0, 0.8, 2)).toBe(1);
    expect(seen(turned, 'topDown', 0, -0.8, 2)).toBe(0);
  });

  it('leaves the picture alone when there is nothing to turn', () => {
    const tex = picture(4, 2);
    expect(turnPicture(tex, 'cylindrical', 0)).toBe(tex);
    expect(turnPicture(tex, 'cylindrical', 360)).toBe(tex);
    expect(turnPicture(tex, 'uv', 90)).toBe(tex);
    expect(turnPicture(tex, 'topDown', 30)).toBe(tex);
  });
});

describe('pictureTurn', () => {
  it('gives the angle each mapping uses', () => {
    expect(pictureTurn('cylindrical', 365)).toBe(5);
    expect(pictureTurn('spherical', -5)).toBe(355);
    expect(pictureTurn('topDown', 100)).toBe(90);
    expect(pictureTurn('topDown', 350)).toBe(0);
    expect(pictureTurn('uv', 90)).toBe(0);
  });
});
