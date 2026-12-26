export interface Point2 {
  x: number;
  y: number;
}

export type Quad = [Point2, Point2, Point2, Point2]; // TL, TR, BR, BL

export type Matrix3x3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

function solve8(A: number[][], b: number[]): number[] {
  const n = 8;
  for (let i = 0; i < n; i++) {
    let piv = i;
    let pivAbs = Math.abs(A[i][i]);
    for (let k = i + 1; k < n; k++) {
      const v = Math.abs(A[k][i]);
      if (v > pivAbs) {
        pivAbs = v;
        piv = k;
      }
    }
    if (pivAbs < 1e-12) {
      throw new Error('homography: singular matrix');
    }
    if (piv !== i) {
      const tmp = A[i];
      A[i] = A[piv];
      A[piv] = tmp;
      const tb = b[i];
      b[i] = b[piv];
      b[piv] = tb;
    }
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = A[k][i] / A[i][i];
      if (f === 0) continue;
      for (let j = i; j < n; j++) {
        A[k][j] -= f * A[i][j];
      }
      b[k] -= f * b[i];
    }
  }
  const x = new Array<number>(n);
  for (let i = 0; i < n; i++) x[i] = b[i] / A[i][i];
  return x;
}

export function fromQuad(srcQuad: Quad, dstQuad: Quad): Matrix3x3 {
  // DLT, h8 fixed at 1
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = srcQuad[i];
    const { x: X, y: Y } = dstQuad[i];
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y]);
    b.push(X);
    A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]);
    b.push(Y);
  }
  const h = solve8(A, b);
  return [
    [h[0], h[1], h[2]],
    [h[3], h[4], h[5]],
    [h[6], h[7], 1],
  ];
}

export function applyHomography(H: Matrix3x3, x: number, y: number): Point2 {
  const w = H[2][0] * x + H[2][1] * y + H[2][2];
  if (Math.abs(w) < 1e-15) return { x: 0, y: 0 };
  return {
    x: (H[0][0] * x + H[0][1] * y + H[0][2]) / w,
    y: (H[1][0] * x + H[1][1] * y + H[1][2]) / w,
  };
}

export function invertHomography(H: Matrix3x3): Matrix3x3 {
  const a = H[0][0], b = H[0][1], c = H[0][2];
  const d = H[1][0], e = H[1][1], f = H[1][2];
  const g = H[2][0], h = H[2][1], i = H[2][2];
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H2 = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) throw new Error('homography: non-invertible');
  const inv = 1 / det;
  return [
    [A * inv, D * inv, G * inv],
    [B * inv, E * inv, H2 * inv],
    [C * inv, F * inv, I * inv],
  ];
}
