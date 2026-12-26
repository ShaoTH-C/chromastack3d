import { describe, expect, it } from 'vitest';
import {
  FULL_FRAME,
  fitFrame,
  guessRatio,
  isFullFrame,
  mirrorFrame,
  moveFrame,
  ratioOf,
  resizeFrame,
  turnFrame,
  type Frame,
} from '../cropFrame';

const MIN = { w: 0.05, h: 0.05 };
const MID: Frame = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };

function near(f: Frame, want: Frame) {
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(f[k], k).toBeCloseTo(want[k], 9);
}

describe('moveFrame', () => {
  it('moves and stops at the edges', () => {
    near(moveFrame(MID, 0.1, -0.1), { x: 0.35, y: 0.15, w: 0.5, h: 0.5 });
    near(moveFrame(MID, 1, 1), { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    near(moveFrame(MID, -1, -1), { x: 0, y: 0, w: 0.5, h: 0.5 });
  });
});

describe('resizeFrame, free', () => {
  it('drags one edge or two', () => {
    near(resizeFrame(MID, 'e', 0.1, 0.3, null, MIN), { x: 0.25, y: 0.25, w: 0.6, h: 0.5 });
    near(resizeFrame(MID, 'nw', -0.05, 0.1, null, MIN), { x: 0.2, y: 0.35, w: 0.55, h: 0.4 });
  });

  it('stops at the picture and at the smallest size', () => {
    near(resizeFrame(MID, 'se', 2, 2, null, MIN), { x: 0.25, y: 0.25, w: 0.75, h: 0.75 });
    near(resizeFrame(MID, 'w', 2, 0, null, MIN), { x: 0.7, y: 0.25, w: 0.05, h: 0.5 });
    near(resizeFrame(MID, 'n', 0, -2, null, MIN), { x: 0.25, y: 0, w: 0.5, h: 0.75 });
  });
});

describe('resizeFrame, fixed ratio', () => {
  it('keeps the ratio and the opposite corner', () => {
    const f = resizeFrame(MID, 'se', 0.2, 0, 2, MIN);
    near(f, { x: 0.25, y: 0.25, w: 0.7, h: 0.35 });
    const g = resizeFrame(MID, 'nw', 0, -0.1, 1, MIN);
    near(g, { x: 0.15, y: 0.15, w: 0.6, h: 0.6 });
  });

  it('shrinks when the pointer goes inward on one axis', () => {
    near(resizeFrame(MID, 'se', -0.2, 0, 1, MIN), { x: 0.25, y: 0.25, w: 0.3, h: 0.3 });
  });

  it('grows an edge around the middle of the frame', () => {
    near(resizeFrame(MID, 'e', 0.1, 0, 1, MIN), { x: 0.25, y: 0.2, w: 0.6, h: 0.6 });
    near(resizeFrame(MID, 's', 0, 0.1, 1, MIN), { x: 0.2, y: 0.25, w: 0.6, h: 0.6 });
  });

  it('never leaves the picture', () => {
    near(resizeFrame(MID, 'se', 5, 5, 1, MIN), { x: 0.25, y: 0.25, w: 0.75, h: 0.75 });
    near(resizeFrame(MID, 'e', 5, 0, 1, MIN), { x: 0.25, y: 0.125, w: 0.75, h: 0.75 });
    const low: Frame = { x: 0.1, y: 0.6, w: 0.2, h: 0.2 };
    near(resizeFrame(low, 'e', 5, 0, 1, MIN), { x: 0.1, y: 0.4, w: 0.6, h: 0.6 });
    const f = resizeFrame(MID, 'nw', -5, -5, 4, MIN);
    near(f, { x: 0, y: 0.5625, w: 0.75, h: 0.1875 });
  });

  it('keeps the smallest size in both directions', () => {
    near(resizeFrame(MID, 'se', -5, -5, 2, MIN), { x: 0.25, y: 0.25, w: 0.1, h: 0.05 });
  });
});

describe('fitFrame', () => {
  it('gives the largest frame of the ratio for a whole picture', () => {
    near(fitFrame(FULL_FRAME, 2), { x: 0, y: 0.25, w: 1, h: 0.5 });
    near(fitFrame(FULL_FRAME, 0.5), { x: 0.25, y: 0, w: 0.5, h: 1 });
  });

  it('keeps the area and the middle of a smaller frame', () => {
    const side = Math.sqrt(0.6 * 0.3);
    const f = fitFrame({ x: 0.2, y: 0.2, w: 0.6, h: 0.3 }, 1);
    near(f, { x: 0.5 - side / 2, y: 0.35 - side / 2, w: side, h: side });
    near(fitFrame(fitFrame(f, 2), 1), f);
  });

  it('stays inside the picture', () => {
    near(fitFrame({ x: 0, y: 0, w: 0.2, h: 0.8 }, 4), { x: 0, y: 0.3, w: 0.8, h: 0.2 });
  });
});

describe('turnFrame and mirrorFrame', () => {
  const f: Frame = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };

  it('follows the picture through a quarter turn', () => {
    near(turnFrame(f, true), { x: 0.4, y: 0.1, w: 0.4, h: 0.3 });
    near(turnFrame(f, false), { x: 0.2, y: 0.6, w: 0.4, h: 0.3 });
    near(turnFrame(turnFrame(f, true), false), f);
    let g = f;
    for (let i = 0; i < 4; i++) g = turnFrame(g, true);
    near(g, f);
  });

  it('mirrors left to right', () => {
    near(mirrorFrame(f), { x: 0.6, y: 0.2, w: 0.3, h: 0.4 });
    near(mirrorFrame(mirrorFrame(f)), f);
  });
});

describe('isFullFrame', () => {
  it('tells the whole picture from a crop', () => {
    expect(isFullFrame(FULL_FRAME)).toBe(true);
    expect(isFullFrame({ x: 0, y: 0, w: 1, h: 0.99 })).toBe(false);
    expect(isFullFrame({ x: 0.01, y: 0, w: 0.99, h: 1 })).toBe(false);
  });
});

describe('ratioOf and guessRatio', () => {
  it('gives the pixel ratio of a choice', () => {
    expect(ratioOf({ kind: 'free', upright: false }, 1.5)).toBeNull();
    expect(ratioOf({ kind: 'original', upright: false }, 1.5)).toBe(1.5);
    expect(ratioOf({ kind: '4:3', upright: false }, 1.5)).toBeCloseTo(4 / 3, 12);
    expect(ratioOf({ kind: '4:3', upright: true }, 1.5)).toBeCloseTo(3 / 4, 12);
  });

  it('finds the choice again from a saved crop', () => {
    expect(guessRatio(1.5, 1.5)).toEqual({ kind: 'original', upright: false });
    expect(guessRatio(1.5, 1)).toEqual({ kind: '3:2', upright: false });
    expect(guessRatio(9 / 16 + 0.003, 1.5)).toEqual({ kind: '16:9', upright: true });
    expect(guessRatio(1.004, 1.5)).toEqual({ kind: '1:1', upright: false });
    expect(guessRatio(2.2, 1.5)).toEqual({ kind: 'free', upright: false });
  });
});
