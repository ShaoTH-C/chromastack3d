import { describe, expect, it } from 'vitest';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import type { Filament } from '../../color/mixing';
import { STACK_LAYERS, layoutCard, makeCardSpec, stackReflectance } from '../../calibration/card';
import type { Quad } from '../homography';
import { findMarks, type Photo } from '../marks';
import { readCard } from '../readCard';
import { marksOf, onPhoto, renderCard, type Shot } from './synth';

const lib = new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const W = 'bambu-white';
const layout = layoutCard(makeCardSpec([W, 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'], W, lib)!);
const white = stackReflectance(new Array<string>(STACK_LAYERS).fill(W), W, lib);
const truth = layout.patches.map((p) => stackReflectance(p.stack, W, lib).map((v, c) => v / white[c]));
const patchAt = (col: number, row: number) => layout.patches.findIndex((p) => p.col === col && p.row === row);

const flat: Quad = [
  { x: 40, y: 90 },
  { x: 480, y: 90 },
  { x: 480, y: 320 },
  { x: 40, y: 320 },
];
const tilted: Quad = [
  { x: 450, y: 290 },
  { x: 65, y: 330 },
  { x: 30, y: 100 },
  { x: 490, y: 70 },
];
const anywhere: Quad = [
  { x: 104, y: 120 },
  { x: 416, y: 120 },
  { x: 416, y: 280 },
  { x: 104, y: 280 },
];
const shoot = (shot: Partial<Shot>) => renderCard(layout, lib, { width: 520, height: 400, corners: flat, ...shot });
const marked = (corners: Quad) => marksOf(layout, corners) as Quad;

function worstRatioError(photo: Photo, gamma = 1) {
  const reading = readCard(photo, layout, findMarks(photo, layout)!);
  let worst = 0;
  reading.patches.forEach((p, i) => {
    if (p.skip) return;
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(p.ratio[c] - Math.pow(truth[i][c], gamma)));
  });
  return { worst, reading };
}

describe('reading the patches', () => {
  it('gets every patch relative to white', () => {
    const { worst, reading } = worstRatioError(shoot({}));
    expect(reading.problem).toBeUndefined();
    expect(reading.blurry).toBe(false);
    expect(reading.patches.filter((p) => p.skip)).toHaveLength(0);
    expect(worst).toBeLessThan(0.02);
  });

  it('is not fooled by uneven light, a colour cast, noise and perspective', () => {
    const photo = shoot({ corners: tilted, light: [0.6, 1], cast: [1, 0.9, 0.72], noise: 0.012, seed: 7 });
    const { worst, reading } = worstRatioError(photo);
    expect(reading.problem).toBeUndefined();
    expect(reading.patches.filter((p) => p.skip).length).toBeLessThanOrEqual(1);
    expect(worst).toBeLessThan(0.04);
  });

  it('passes the tone curve of the camera on to the fit', () => {
    const { worst } = worstRatioError(shoot({ gamma: 1.3 }), 1.3);
    expect(worst).toBeLessThan(0.02);
  });

  it('reads nothing when the light left a channel empty', () => {
    const photo = shoot({ cast: [1, 0.7, 0] });
    const { patches } = readCard(photo, layout, marked(flat));
    expect(patches.every((p) => p.skip)).toBe(true);
  });

  it('skips a patch with glare on it and keeps the rest', () => {
    const p = layout.patches[17];
    const photo = shoot({ glare: { x: (p.x0 + p.x1) / 2, y: (p.y0 + p.y1) / 2, r: 3.5 } });
    const { worst, reading } = worstRatioError(photo);
    expect(reading.patches[17].skip).toBe('glare');
    // still there for whoever wants to keep it
    expect(Math.min(...reading.patches[17].ratio)).toBeGreaterThan(0.1);
    expect(reading.patches.filter((q) => q.skip).length).toBeLessThanOrEqual(3);
    expect(worst).toBeLessThan(0.03);
  });

  it('uses a patch with one full channel and says which', () => {
    const photo = shoot({});
    const { x0, x1, y0, y1 } = layout.patches[17];
    const [a, b] = onPhoto(layout, flat, [{ x: x0, y: y0 }, { x: x1, y: y1 }]);
    for (let y = Math.ceil(a.y); y < b.y; y++) {
      for (let x = Math.ceil(a.x); x < b.x; x++) photo.data[(y * photo.width + x) * 4] = 255;
    }
    const p = readCard(photo, layout, findMarks(photo, layout)!).patches[17];
    expect([p.skip, p.clipped]).toEqual([undefined, [true, false, false]]);
  });

  it('looks at the table around the card', () => {
    const { around } = readCard(shoot({ cast: [1, 0.9, 0.72] }), layout, marked(flat));
    [0.25, 0.22, 0.2].forEach((v, c) => expect(around?.[c]).toBeCloseTo(v, 1));
    const filled = marked([{ x: 1, y: 1 }, { x: 519, y: 1 }, { x: 519, y: 279 }, { x: 1, y: 279 }]);
    const cropped = renderCard(layout, lib, { width: 520, height: 280, corners: [{ x: 1, y: 1 }, { x: 519, y: 1 }, { x: 519, y: 279 }, { x: 1, y: 279 }] });
    expect(readCard(cropped, layout, filled).around).toBeUndefined();
  });

  it('skips the patches whose white is blown out instead of reading them too light', () => {
    const reading = readCard(shoot({ exposure: 1, light: [0.7, 1.2] }), layout, marked(flat));
    reading.patches.forEach((p, i) => {
      if (layout.patches[i].col <= 2) expect(p.skip, `patch ${i}`).toBeUndefined();
      if (p.skip) return;
      for (let c = 0; c < 3; c++) {
        if (truth[i][c] > 0.1) expect(Math.abs(p.ratio[c] / truth[i][c] - 1), `patch ${i}`).toBeLessThan(0.06);
      }
    });
    expect(reading.patches.filter((p) => p.skip === 'glare').length).toBeGreaterThanOrEqual(5);
  });

  it('flags the patches that lie in shadow, also when others are off the photo', () => {
    const corners = flat.map((p) => ({ x: p.x, y: p.y - 132 })) as Quad;
    const photo = renderCard(layout, lib, {
      width: 520,
      height: 240,
      corners,
      shade: { x0: 33, y0: 33, x1: 60, y1: 49, light: 0.3 },
    });
    const reading = readCard(photo, layout, marked(corners));
    const shaded = [patchAt(3, 3), patchAt(4, 3)];
    reading.patches.forEach((p, i) => {
      const expected = layout.patches[i].row === 0 ? 'unread' : shaded.includes(i) ? 'shadow' : undefined;
      expect(p.skip, `patch ${i}`).toBe(expected);
    });
  });
});

describe('judging the photo', () => {
  it.each([
    ['dark', { exposure: 0.2 }],
    ['overexposed', { exposure: 1.25 }],
  ] as const)('refuses a %s photo', (problem, shot) => {
    expect(readCard(shoot(shot), layout, marked(flat)).problem).toBe(problem);
  });

  it('reads a blurry photo and says that it is', () => {
    const reading = readCard(shoot({ blur: 4 }), layout, marked(flat));
    expect(reading.problem).toBeUndefined();
    expect(reading.blurry).toBe(true);
  });

  it('refuses a card that is too small in the frame', () => {
    const corners: Quad = [
      { x: 150, y: 150 },
      { x: 380, y: 150 },
      { x: 380, y: 270 },
      { x: 150, y: 270 },
    ];
    expect(readCard(shoot({ corners }), layout, marked(corners)).problem).toBe('small');
  });

  it('says so when the grid is not on the marks', () => {
    const marks = marked(flat);
    marks[2] = { x: marks[2].x - 45, y: marks[2].y - 30 };
    expect(readCard(shoot({}), layout, marks).problem).toBe('offMarks');
    expect(readCard(shoot({}), layout, anywhere).problem).toBe('offMarks');
  });

  it('blames the light, not the grid, when nothing in the photo is bright', () => {
    expect(readCard(shoot({ exposure: 0.2 }), layout, anywhere).problem).toBe('dark');
  });

  it('blames the grid, not the light, when it lies on a dark desk next to the card', () => {
    const corners = flat.map((p) => ({ x: p.x, y: p.y + 250 })) as Quad;
    const photo = shoot({ corners, background: [0.02, 0.02, 0.03] });
    expect(readCard(photo, layout, marked(flat)).problem).toBe('offMarks');
  });

  it('does not fall over when all four marks are in one place', () => {
    const p = { x: 200, y: 200 };
    expect(readCard(shoot({}), layout, [p, p, p, p]).problem).toBeDefined();
  });
});
