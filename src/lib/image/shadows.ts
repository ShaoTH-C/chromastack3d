import type { LAB } from '../color/conversion';
import { sameHue } from '../color/hueCast';

const BLACK_L = 36;
const BLACK_C = 7.5;
// too dark to give a hue. below 100 it is bark
const DEEP_L = 24;
const DEEP_C = 14;
const DEEP_GREEN = [100, 152];
const LEAF_L = 60;
const LEAF_C = 8;
const DARK_LEAF_L = 45;
const GREEN = [90, 152];
// a frog has two greens, a sign one, trees have more
const LEAF_SHADES = 3;
const SHADE_SHARE = 0.003;
const LEAVES_SHARE = 0.1;
const MIN_SHARE = 0.002;
const MAX_SHARE = 0.08;
const FULL_BLACK = 10;

export interface Shadow {
  from: number;
  host: number;
}

// Small near-black areas inside dark leaves, a gap in the trees.
// Their cells get labels past the last colour, one per colour that has some
export function markShadows(labels: Uint16Array, width: number, colors: LAB[]): Shadow[] {
  const n = labels.length;
  const k = colors.length;
  const count = new Uint32Array(k);
  let filled = 0;
  for (const l of labels) {
    if (l >= k) continue;
    count[l]++;
    filled++;
  }
  if (!filled) return [];
  const chroma = colors.map((c) => Math.hypot(c.a, c.b));
  // tone sliders and faded photos lift the black
  const used = colors.map((_, i) => i).filter((i) => count[i]);
  const darkest = used.reduce((a, b) => (colors[b].l < colors[a].l ? b : a));
  const lift = chroma[darkest] < BLACK_C ? Math.max(0, colors[darkest].l - FULL_BLACK) : 0;
  const lifted = (l: number) => lift + l * (1 - lift / 100);
  const black = colors.map(
    (c, i) =>
      (c.l < lifted(BLACK_L) && chroma[i] < BLACK_C) ||
      (c.l < lifted(DEEP_L) && chroma[i] < DEEP_C && hueIn(c, DEEP_GREEN)),
  );
  const leaf = colors.map((c, i) => hueIn(c, GREEN) && !black[i] && c.l < lifted(LEAF_L) && chroma[i] >= LEAF_C);
  const leaves = count.filter((_, i) => leaf[i]);
  const shades = leaves.filter((cells) => cells >= SHADE_SHARE * filled).length;
  if (shades < LEAF_SHADES || leaves.reduce((a, b) => a + b, 0) < LEAVES_SHARE * filled) return [];

  const seen = new Uint8Array(n);
  const cells = new Int32Array(n);
  const edge = new Uint32Array(k);
  const areas: { cells: Int32Array; host: number }[] = [];
  for (let s = 0; s < n; s++) {
    if (seen[s] || !black[labels[s]]) continue;
    seen[s] = 1;
    cells[0] = s;
    edge.fill(0);
    let size = 1;
    let border = 0;
    for (let i = 0; i < size; i++) {
      const p = cells[i];
      const x = p % width;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
        if (q < 0 || q >= n) continue;
        const l = labels[q];
        if (black[l]) {
          if (seen[q]) continue;
          seen[q] = 1;
          cells[size++] = q;
        } else {
          border++;
          if (l < k) edge[l]++;
        }
      }
    }
    if (size > MAX_SHARE * filled) continue;
    let leafy = 0;
    let dark = 0;
    let other = 0;
    let host = -1;
    edge.forEach((cells, i) => {
      if (leaf[i]) {
        leafy += cells;
        if (colors[i].l < lifted(DARK_LEAF_L)) dark += cells;
        if (cells && (host < 0 || cells * chroma[i] > edge[host] * chroma[host])) host = i;
      } else if (chroma[i] >= 10 && colors[i].l < lifted(LEAF_L)) other += cells;
    });
    if (leafy < 0.3 * border || dark < 0.15 * border || other > leafy / 2) continue;
    areas.push({ cells: cells.slice(0, size), host });
  }

  const sums = new Map<number, Map<number, number>>();
  for (const { cells: area, host } of areas) {
    for (const p of area) {
      const hosts = sums.get(labels[p]) ?? new Map<number, number>();
      hosts.set(host, (hosts.get(host) ?? 0) + 1);
      sums.set(labels[p], hosts);
    }
  }
  const out: Shadow[] = [];
  for (const [from, hosts] of sums) {
    const host = [...hosts].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    const total = [...hosts].reduce((sum, [h, size]) => sum + (sameHue(colors[h], colors[host]) ? size : 0), 0);
    if (total >= MIN_SHARE * filled) out.push({ from, host });
  }
  for (const { cells: area, host } of areas) {
    for (const p of area) {
      const at = out.findIndex((s) => s.from === labels[p]);
      if (at >= 0 && sameHue(colors[host], colors[out[at].host])) labels[p] = k + at;
    }
  }
  return out;
}

function hueIn({ a, b }: LAB, [from, to]: number[]): boolean {
  const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return hue > from && hue < to;
}
