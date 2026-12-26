import { describe, it, expect } from 'vitest';
import {
  fromQuad,
  applyHomography,
  invertHomography,
  type Quad,
} from '../homography';

const unit: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

describe('homography fromQuad', () => {
  it('identity for src == dst', () => {
    const H = fromQuad(unit, unit);
    expect(H[0][0]).toBeCloseTo(1, 10);
    expect(H[1][1]).toBeCloseTo(1, 10);
    expect(H[2][2]).toBeCloseTo(1, 10);
    const p = applyHomography(H, 0.37, 0.62);
    expect(p.x).toBeCloseTo(0.37, 8);
    expect(p.y).toBeCloseTo(0.62, 8);
  });

  it('maps unit square to known trapezoid corners exactly', () => {
    const trap: Quad = [
      { x: 100, y: 200 },
      { x: 400, y: 220 },
      { x: 420, y: 500 },
      { x: 80, y: 480 },
    ];
    const H = fromQuad(unit, trap);
    for (let i = 0; i < 4; i++) {
      const got = applyHomography(H, unit[i].x, unit[i].y);
      expect(got.x).toBeCloseTo(trap[i].x, 6);
      expect(got.y).toBeCloseTo(trap[i].y, 6);
    }
  });

  it('uniform scale 1 -> 10', () => {
    const big: Quad = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const H = fromQuad(unit, big);
    const p = applyHomography(H, 0.5, 0.5);
    expect(p.x).toBeCloseTo(5, 8);
    expect(p.y).toBeCloseTo(5, 8);
  });
});

describe('invertHomography round-trip', () => {
  it('H . H^-1 maps a point back to itself', () => {
    const trap: Quad = [
      { x: 100, y: 200 },
      { x: 400, y: 220 },
      { x: 420, y: 500 },
      { x: 80, y: 480 },
    ];
    const H = fromQuad(unit, trap);
    const Hi = invertHomography(H);
    const x = 0.3;
    const y = 0.7;
    const fwd = applyHomography(H, x, y);
    const back = applyHomography(Hi, fwd.x, fwd.y);
    expect(back.x).toBeCloseTo(x, 6);
    expect(back.y).toBeCloseTo(y, 6);
  });

  it('inv(inv(H)) ~= H', () => {
    const trap: Quad = [
      { x: 5, y: 12 },
      { x: 95, y: 8 },
      { x: 100, y: 88 },
      { x: 10, y: 90 },
    ];
    const H = fromQuad(unit, trap);
    const HH = invertHomography(invertHomography(H));
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        expect(HH[i][j] / H[2][2]).toBeCloseTo(H[i][j] / H[2][2], 6);
      }
    }
  });
});

describe('homography degenerate input', () => {
  it('throws on collinear src points', () => {
    const collinear: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
    ];
    expect(() => fromQuad(collinear, unit)).toThrow();
  });
});
