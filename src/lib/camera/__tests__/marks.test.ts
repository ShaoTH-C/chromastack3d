import { describe, expect, it } from 'vitest';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import type { Filament } from '../../color/mixing';
import { layoutCard, makeCardSpec, type CardLayout } from '../../calibration/card';
import type { Point2, Quad } from '../homography';
import { findMarks, snapToMark } from '../marks';
import { readCard } from '../readCard';
import { marksOf, pose, renderCard, type Shot } from './synth';

const lib = new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const W = 'bambu-white';
const card = (...colors: string[]) => layoutCard(makeCardSpec([W, ...colors], W, lib)!);
const cards: Record<string, CardLayout> = {
  four: card('bambu-cyan', 'bambu-magenta', 'bambu-yellow'),
  three: card('bambu-red', 'bambu-blue'),
  two: card('bambu-black'),
};
const real: Partial<Shot> = { soft: 0.5, noise: 0.01, light: [0.75, 1] };

function shoot(
  layout: CardLayout,
  size: number | [number, number],
  view: Parameters<typeof pose>[3],
  shot: Partial<Shot> = {},
) {
  const [width, height] = typeof size === 'number' ? [size, size] : size;
  const corners = pose(layout, width, height, view);
  return { photo: renderCard(layout, lib, { width, height, corners, ...shot }), truth: marksOf(layout, corners) };
}

function worstMiss(marks: Quad | null, truth: Point2[]): number {
  if (!marks) return Infinity;
  return Math.max(...truth.map((e, i) => Math.hypot(marks[i].x - e.x, marks[i].y - e.y)));
}

describe('finding the marks', () => {
  it.each([
    ['four', [520, 400]],
    ['three', [400, 360]],
    ['two', [360, 260]],
  ] as const)('of the %s spool card straight on', (name, size) => {
    const layout = cards[name];
    const { photo, truth } = shoot(layout, [size[0], size[1]], {});
    const marks = findMarks(photo, layout);
    expect(worstMiss(marks, truth)).toBeLessThan(1.5);
    expect(readCard(photo, layout, marks!).problem).toBeUndefined();
  });

  it.each([
    ['four', 520, 30],
    ['four', 520, 45],
    ['four', 520, 135],
    ['four', 520, 250],
    ['three', 420, 45],
    ['two', 340, 30],
    ['two', 340, 45],
  ] as const)('of the %s spool card in a %i px frame turned by %i degrees', (name, size, angle) => {
    const layout = cards[name];
    const { photo, truth } = shoot(layout, size, { angle }, real);
    const marks = findMarks(photo, layout);
    expect(worstMiss(marks, truth)).toBeLessThan(2);
    const reading = readCard(photo, layout, marks!);
    expect(reading.problem).toBeUndefined();
    expect(reading.blurry).toBe(false);
  });

  it.each([
    ['four', 0],
    ['four', 45],
    ['four', 90],
    ['two', 30],
  ] as const)('of the %s spool card turned by %i degrees with the phone 45 degrees off', (name, angle) => {
    const layout = cards[name];
    const { photo, truth } = shoot(layout, name === 'four' ? 520 : 340, { angle, tilt: 45 }, real);
    const marks = findMarks(photo, layout);
    expect(worstMiss(marks, truth)).toBeLessThan(2);
    expect(readCard(photo, layout, marks!).problem).toBeUndefined();
  });

  it('with things lying around that look like marks', () => {
    const layout = cards.four;
    const clutter = [
      { x: -18, y: -18, size: 12, hole: 7.2 },
      { x: 133, y: -18, size: 12, hole: 7.2 },
      { x: 133, y: 78, size: 12, hole: 7.2 },
      { x: -18, y: 78, size: 12, hole: 7.2 },
      { x: 57, y: -28, size: 20 },
      { x: 20, y: 85, size: 6, hole: 3.6 },
    ];
    const { photo, truth } = shoot(layout, [640, 480], { fill: 0.6 }, { clutter, background: [0.8, 0.78, 0.75] });
    expect(worstMiss(findMarks(photo, layout), truth)).toBeLessThan(1.5);
  });

  it.each([
    ['white paper', [0.9, 0.9, 0.88]],
    ['a dark desk', [0.02, 0.02, 0.03]],
  ] as const)('of the small card on %s', (_, background) => {
    const layout = cards.two;
    const { photo, truth } = shoot(layout, 340, { angle: 20, fill: 0.7 }, { ...real, background: [background[0], background[1], background[2]] });
    expect(worstMiss(findMarks(photo, layout), truth)).toBeLessThan(2);
  });

  it('of a card that fills a third of a large photo', () => {
    const layout = cards.four;
    const { photo, truth } = shoot(layout, [1200, 800], { angle: 15, tilt: 20, fill: 0.45 }, { samples: 1 });
    const marks = findMarks(photo, layout);
    expect(worstMiss(marks, truth)).toBeLessThan(2);
    expect(readCard(photo, layout, marks!).problem).toBeUndefined();
  });

  it('finds nothing in a photo without a card, or of another card', () => {
    const corners: Quad = [
      { x: 900, y: 900 },
      { x: 1300, y: 900 },
      { x: 1300, y: 1100 },
      { x: 900, y: 1100 },
    ];
    const empty = renderCard(cards.four, lib, { width: 520, height: 400, corners, noise: 0.02 });
    expect(findMarks(empty, cards.four)).toBeNull();
    expect(findMarks(shoot(cards.two, [360, 260], {}).photo, cards.four)).toBeNull();
  });

  it('snaps a roughly placed corner onto its mark', () => {
    const layout = cards.four;
    const { photo, truth } = shoot(layout, [400, 520], { angle: 84, tilt: 15 }, { noise: 0.01 });
    truth.forEach((e, i) => {
      const dropped = { x: e.x + (i % 2 ? 9 : -7), y: e.y + (i < 2 ? 6 : -8) };
      const snapped = snapToMark(photo, dropped, 55)!;
      expect(Math.hypot(snapped.x - e.x, snapped.y - e.y)).toBeLessThan(1.5);
    });
    const middle = { x: (truth[0].x + truth[2].x) / 2, y: (truth[0].y + truth[2].y) / 2 };
    expect(snapToMark(photo, middle, 55)).toBeNull();
  });
});
