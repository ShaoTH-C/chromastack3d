import { latheSoup, type Soup } from '../shapes';

export function boxSoup(sx: number, sy: number, sz: number): Float32Array {
  const x = sx / 2;
  const y = sy / 2;
  const c = [
    [-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0],
    [-x, -y, sz], [x, -y, sz], [x, y, sz], [-x, y, sz],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
    [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ];
  return new Float32Array(faces.flatMap((f) => f.flatMap((i) => c[i])));
}

export function cylinderSoup(radius: number, height: number, segments = 96): Soup {
  return latheSoup([[radius, 0], [radius, height]], segments);
}

export function sphereSoup(radius: number, segments = 64): Soup {
  const rings = Math.max(4, segments >> 1);
  const profile: [number, number][] = [];
  for (let i = 0; i <= rings; i++) {
    const a = (i / rings - 0.5) * Math.PI;
    const r = i === 0 || i === rings ? 0 : radius * Math.cos(a);
    profile.push([r, radius * Math.sin(a)]);
  }
  return latheSoup(profile, segments);
}
