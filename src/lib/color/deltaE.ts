// CIEDE2000 after Sharma, Wu and Dalal (2005)
import type { LAB } from './conversion';

const DEG = Math.PI / 180;

export function deltaE2000(a: LAB, b: LAB): number {
  const { l: L1, a: a1, b: b1 } = a;
  const { l: L2, a: a2, b: b2 } = b;

  const avgL = (L1 + L2) / 2;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const avgC = (C1 + C2) / 2;

  const G =
    0.5 *
    (1 - Math.sqrt(Math.pow(avgC, 7) / (Math.pow(avgC, 7) + Math.pow(25, 7))));

  const a1p = a1 * (1 + G);
  const a2p = a2 * (1 + G);

  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const avgCp = (C1p + C2p) / 2;

  const h1p = atan2deg(b1, a1p);
  const h2p = atan2deg(b2, a2p);

  let dhp = h2p - h1p;
  if (C1p * C2p === 0) dhp = 0;
  else if (dhp > 180) dhp -= 360;
  else if (dhp < -180) dhp += 360;

  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * DEG) / 2);

  let avgHp = h1p + h2p;
  if (C1p * C2p === 0) avgHp = h1p + h2p;
  else if (Math.abs(h1p - h2p) > 180) {
    avgHp = h1p + h2p < 360 ? avgHp + 360 : avgHp - 360;
  }
  avgHp /= 2;

  const T =
    1 -
    0.17 * Math.cos((avgHp - 30) * DEG) +
    0.24 * Math.cos(2 * avgHp * DEG) +
    0.32 * Math.cos((3 * avgHp + 6) * DEG) -
    0.2 * Math.cos((4 * avgHp - 63) * DEG);

  const Sl = 1 + (0.015 * Math.pow(avgL - 50, 2)) / Math.sqrt(20 + Math.pow(avgL - 50, 2));
  const Sc = 1 + 0.045 * avgCp;
  const Sh = 1 + 0.015 * avgCp * T;

  const dTheta = 30 * Math.exp(-Math.pow((avgHp - 275) / 25, 2));
  const Rc =
    2 * Math.sqrt(Math.pow(avgCp, 7) / (Math.pow(avgCp, 7) + Math.pow(25, 7)));
  const Rt = -Math.sin(2 * dTheta * DEG) * Rc;

  return Math.sqrt(
    Math.pow(dLp / Sl, 2) +
      Math.pow(dCp / Sc, 2) +
      Math.pow(dHp / Sh, 2) +
      Rt * (dCp / Sc) * (dHp / Sh),
  );
}

function atan2deg(y: number, x: number): number {
  if (y === 0 && x === 0) return 0;
  let d = Math.atan2(y, x) / DEG;
  if (d < 0) d += 360;
  return d;
}
