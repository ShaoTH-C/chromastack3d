import { describe, expect, it } from 'vitest';
import { hexToRgb, rgbToLab } from '../../color/conversion';
import { markShadows } from '../shadows';

const SIDE = 60;
const [SKY, OLIVE, BLACK, NAVY, LEAF, MOSS, FUR, SUNLIT, DEEP, BARK] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const COLORS = [
  '#d7efef', '#3e3f1a', '#101412', '#10204a', '#5e5f15', '#555e3e', '#4a2e1e', '#8d9a45', '#1f2317', '#292617',
].map((h) => rgbToLab(hexToRgb(h)));

type Box = [x: number, y: number, size: number, label: number];

function grid(back: number, ...boxes: Box[]): Uint16Array {
  const out = new Uint16Array(SIDE * SIDE).fill(back);
  for (const [x, y, size, label] of boxes) {
    for (let j = y; j < Math.min(SIDE, y + size); j++) out.fill(label, j * SIDE + x, j * SIDE + Math.min(SIDE, x + size));
  }
  return out;
}

const at = (labels: Uint16Array, x: number, y: number) => labels[y * SIDE + x];

const TREES: Box[] = [[26, 0, 60, LEAF], [0, 50, 26, MOSS]];
const ELSEWHERE: Box[] = [[0, 46, 14, OLIVE], [14, 46, 14, LEAF], [28, 46, 14, MOSS]];

describe('markShadows', () => {
  it('ties a black gap in dark leaves to the leaves', () => {
    const labels = grid(OLIVE, ...TREES, [20, 20, 10, BLACK]);
    expect(markShadows(labels, SIDE, COLORS)).toEqual([{ from: BLACK, host: LEAF }]);
    expect(at(labels, 25, 25)).toBe(COLORS.length);
    expect(at(labels, 5, 5)).toBe(OLIVE);
  });

  it('takes a green close to black along, not bark', () => {
    const labels = grid(OLIVE, ...TREES, [20, 20, 6, BLACK], [20, 26, 6, DEEP], [10, 5, 6, BARK]);
    expect(markShadows(labels, SIDE, COLORS).map((s) => s.from)).toEqual([BLACK, DEEP]);
    expect(at(labels, 12, 8)).toBe(BARK);
  });

  it('sees the same gap in a picture with lifted blacks', () => {
    const faded = COLORS.map((c) => ({ ...c, l: 38 + 0.6 * c.l }));
    const labels = grid(OLIVE, ...TREES, [20, 20, 10, BLACK]);
    expect(markShadows(labels, SIDE, faded)).toEqual([{ from: BLACK, host: LEAF }]);
  });

  it.each([
    ['black on something light', grid(SKY, ...ELSEWHERE, [20, 20, 10, BLACK])],
    ['black on a cut-out', grid(0xffff, ...ELSEWHERE, [20, 20, 10, BLACK])],
    ['black between two hues', grid(OLIVE, ...TREES, [25, 0, 50, NAVY], [20, 20, 10, BLACK])],
    ['black on sunlit grass', grid(SUNLIT, ...ELSEWHERE, [20, 20, 10, BLACK])],
    ['a black hat with a little green around it', grid(SKY, [16, 16, 18, OLIVE], [0, 0, 5, LEAF], [9, 0, 5, MOSS], [20, 20, 10, BLACK])],
    ['a black subject', grid(OLIVE, ...TREES, [16, 16, 18, BLACK])],
    ['an eye in dark fur', grid(FUR, ...ELSEWHERE, [20, 20, 10, BLACK])],
    ['an eye in a green frog', grid(OLIVE, [26, 0, 60, LEAF], [20, 20, 10, BLACK])],
    ['no black at all', grid(OLIVE, ...TREES, [20, 20, 10, SKY])],
  ])('leaves %s alone', (_, labels) => {
    const before = labels.slice();
    expect(markShadows(labels, SIDE, COLORS)).toEqual([]);
    expect(labels).toEqual(before);
  });

  it('splits a black that is a gap here and a subject there', () => {
    const labels = grid(OLIVE, [0, 24, 30, LEAF], [30, 40, 30, MOSS], [30, 0, 30, SKY], [5, 20, 8, BLACK], [40, 10, 8, BLACK]);
    expect(markShadows(labels, SIDE, COLORS)).toHaveLength(1);
    expect(at(labels, 8, 24)).toBe(COLORS.length);
    expect(at(labels, 44, 14)).toBe(BLACK);
  });
});
