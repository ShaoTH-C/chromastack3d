import { describe, expect, it } from 'vitest';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import type { Filament } from '../../color/mixing';
import { layoutCard, makeCardSpec } from '../../calibration/card';
import type { Point2, Quad } from '../homography';
import { findMarks } from '../marks';
import { readCard } from '../readCard';
import { checkMarks, settleMarks } from '../rings';
import { marksOf, onPhoto, pose, renderCard } from './synth';

const lib = new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const W = 'bambu-white';
const four = layoutCard(makeCardSpec([W, 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'], W, lib)!);
const two = layoutCard(makeCardSpec([W, 'bambu-black'], W, lib)!);

const [width, height] = [520, 400];
const corners = pose(four, width, height, { angle: 8, tilt: 20 });
const photo = renderCard(four, lib, { width, height, corners, soft: 0.4, noise: 0.01 });
const truth = marksOf(four, corners);

const miss = (marks: Quad | null, expected: Point2[]) =>
  marks ? Math.max(...expected.map((e, i) => Math.hypot(marks[i].x - e.x, marks[i].y - e.y))) : Infinity;
const nudged = (p: Point2, i: number): Point2 => ({ x: p.x + (i % 2 ? 3 : -2), y: p.y + (i < 2 ? -3 : 2) });
const turned = (n: number) => [0, 1, 2, 3].map((i) => nudged(truth[(i + n) % 4], i)) as Quad;

describe('marks put down by hand', () => {
  it('are on when they sit on the rings, and only the top left one is empty', () => {
    const checks = checkMarks(photo, four, truth as Quad)!;
    expect(checks.map((c) => c.on)).toEqual([true, true, true, true]);
    expect(checks[0].hollow).toBeGreaterThan(0.8);
    for (const c of checks.slice(1)) expect(c.hollow).toBeLessThan(0.2);
  });

  it('are pulled onto the rings from a few pixels off', () => {
    expect(miss(turned(0), truth)).toBeGreaterThan(3);
    expect(miss(settleMarks(photo, four, turned(0)), truth)).toBeLessThan(1.5);
  });

  it.each([1, 2, 3])('are turned the right way round when they start %i corners on', (n) => {
    expect(miss(settleMarks(photo, four, turned(n)), truth)).toBeLessThan(1.5);
  });

  it('are turned the right way round on the smallest card', () => {
    const at = pose(two, 360, 260, { angle: 200 });
    const shot = renderCard(two, lib, { width: 360, height: 260, corners: at });
    const real = marksOf(two, at);
    const upsideDown = [2, 3, 0, 1].map((i) => real[i]) as Quad;
    expect(miss(settleMarks(shot, two, upsideDown), real)).toBeLessThan(1.5);
  });

  it('are off when they are nowhere near the card', () => {
    const anywhere: Quad = [
      { x: width * 0.2, y: height * 0.3 },
      { x: width * 0.8, y: height * 0.3 },
      { x: width * 0.8, y: height * 0.7 },
      { x: width * 0.2, y: height * 0.7 },
    ];
    expect(readCard(photo, four, anywhere).problem).toBe('offMarks');
  });

  it('do not take four dark squares for the marks', () => {
    const squares = [
      { x: 8, y: 50 },
      { x: 52, y: 50 },
      { x: 52, y: 72 },
      { x: 8, y: 72 },
    ];
    const at = pose(two, 360, 400, { fill: 0.5 });
    const shot = renderCard(two, lib, {
      width: 360,
      height: 400,
      corners: at,
      background: [0.8, 0.8, 0.8],
      clutter: squares.map((s) => ({ ...s, size: 8 })),
    });
    const marks = onPhoto(two, at, squares) as Quad;
    const checks = checkMarks(shot, two, marks)!;
    for (const c of checks) expect(c.widths).toHaveLength(4);
    expect(checks.some((c) => c.on)).toBe(false);
    expect(settleMarks(shot, two, marks, false)).toBeNull();
    expect(findMarks(shot, two)).not.toBeNull();
  });

  it('find a ring that glare has cut open', () => {
    const flat = pose(four, width, height);
    const f = four.finders[2];
    const glare = { x: f.x1, y: f.cy, r: 2.5, boost: 12 };
    const shot = renderCard(four, lib, { width, height, corners: flat, glare });
    const real = marksOf(four, flat);
    expect(findMarks(shot, four)).toBeNull();
    const rough = real.slice() as Quad;
    rough[2] = { x: real[2].x + 6, y: real[2].y - 5 };
    const settled = settleMarks(shot, four, rough);
    expect(miss(settled, real)).toBeLessThan(1.5);
    expect(readCard(shot, four, settled!).problem).toBeUndefined();
  });
});
