export function opaqueBox(rgba: ArrayLike<number>, width: number, height: number): [x: number, y: number, w: number, h: number] | null {
  let [left, top, right, bottom] = [width, -1, -1, -1];
  for (let y = 0, a = 3; y < height; y++) {
    for (let x = 0; x < width; x++, a += 4) {
      if (!rgba[a]) continue;
      if (top < 0) top = y;
      bottom = y;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  return top < 0 ? null : [left, top, right - left + 1, bottom - top + 1];
}
