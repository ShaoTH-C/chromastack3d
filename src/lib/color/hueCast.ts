import type { LAB } from './conversion';

const WEIGHT = 2;
const FULL_AT = 15;
const TEAL_WEIGHT = 1.5;
const SAME_HUE = Math.cos(Math.PI / 6);

// Near black ΔE2000 sees little but lightness, and the darkest stacks are blue.
// This charges a print lighter than its target for the chroma the target does not have
export function hueCast(target: LAB): (l: number, a: number, b: number) => number {
  const c = Math.hypot(target.a, target.b);
  const ua = c > 0 ? target.a / c : 0;
  const ub = c > 0 ? target.b / c : 0;
  const free = Math.max(3, 8 - c / 4);
  // teal leaves look wrong long before ΔE2000 minds, and print bluer than predicted
  const leafy = TEAL_WEIGHT * unit(-target.a / 2) * unit(-towardTeal(target.a, target.b) / 2.5);
  return (l, a, b) => {
    const teal = leafy > 0 ? leafy * Math.max(0, towardTeal(a, b)) * unit((Math.sqrt(a * a + b * b) - 3) / 5) : 0;
    if (l <= target.l) return teal;
    const along = Math.min(c, Math.max(0, a * ua + b * ub));
    const da = a - along * ua;
    const db = b - along * ub;
    const extra = Math.sqrt(da * da + db * db) - Math.max(free, Math.sqrt(a * a + b * b) / 2);
    return extra > 0 ? teal + WEIGHT * Math.min(1, (l - target.l) / FULL_AT) * extra : teal;
  };
}

const unit = (x: number) => Math.min(1, Math.max(0, x));
// chroma past hue 150 on the way to blue
const towardTeal = (a: number, b: number) => -a / 2 - b * Math.sqrt(0.75);

export function sameHue(p: LAB, q: LAB): boolean {
  return p.a * q.a + p.b * q.b >= SAME_HUE * Math.hypot(p.a, p.b) * Math.hypot(q.a, q.b);
}
