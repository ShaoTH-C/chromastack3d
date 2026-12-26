import { describe, expect, it } from 'vitest';
import { cellRects } from '../rects';
import { seeded } from './meshProbe';

function rowPieces(W: number, H: number, cells: number[]): number {
  let pieces = 0;
  let above = new Set<string>();
  for (let y = 0; y < H; y++) {
    const row = cells.slice(y * W, (y + 1) * W);
    const here = new Set<string>();
    for (let a = 0, b = 1; b <= W; b++) {
      if (b < W && row[b] === row[a]) continue;
      if (row[a] !== 0) here.add(`${a}-${b}=${row[a]}`);
      a = b;
    }
    for (const run of here) if (!above.has(run)) pieces++;
    above = here;
  }
  return pieces;
}

describe('cellRects', () => {
  it('covers each cell once with its own value, in no more pieces than rows alone', () => {
    const rand = seeded(1);
    const below = (n: number) => Math.floor(rand() * n);
    for (let n = 0; n < 300; n++) {
      const W = 1 + below(8);
      const H = 1 + below(8);
      const values = 2 + below(3);
      const cells = Array.from({ length: W * H }, () => below(values));
      const rects = cellRects(W, H, cells);
      const covered = new Array<number>(W * H).fill(0);
      for (let r = 0; r < rects.length; r += 5) {
        const [x0, x1, y0, y1, value] = rects.slice(r, r + 5);
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const i = y * W + x;
            covered[i] = covered[i] === 0 ? value : -1;
          }
        }
      }
      expect(covered).toEqual(cells);
      expect(rects.length / 5).toBeLessThanOrEqual(rowPieces(W, H, cells));
    }
  });

  it('cuts each region the shorter way', () => {
    const cells = [
      '100000000',
      '110022222',
      '111002220',
      '110000200',
      '100000000',
    ].flatMap((row) => Array.from(row, Number));
    expect(cellRects(9, 5, cells)).toEqual(
      [
        [4, 9, 1, 2, 2],
        [5, 8, 2, 3, 2],
        [6, 7, 3, 4, 2],
        [0, 1, 0, 5, 1],
        [1, 2, 1, 4, 1],
        [2, 3, 2, 3, 1],
      ].flat(),
    );
  });

  it('gives one rectangle for a full grid and none for an empty one', () => {
    expect(cellRects(3, 2, [7, 7, 7, 7, 7, 7])).toEqual([0, 3, 0, 2, 7]);
    expect(cellRects(3, 2, [0, 0, 0, 0, 0, 0])).toEqual([]);
  });
});
