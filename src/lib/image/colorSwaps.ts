import { hexToRgb, rgbToLab } from '../color/conversion';
import { deltaE2000 } from '../color/deltaE';
import type { PaletteBin, QuantizedImage } from './contract';

export type ColorSwaps = Record<string, string>;

// below MERGE_DELTA_E, another crop shifts the colours a little
const SAME_DELTA_E = 2;

const lab = (hex: string) => rgbToLab(hexToRgb(hex));

function keyFor(hex: string, swaps: ColorSwaps): string | undefined {
  const at = lab(hex);
  let key: string | undefined;
  let best = SAME_DELTA_E;
  for (const k of Object.keys(swaps)) {
    const d = deltaE2000(lab(k), at);
    if (d < best) {
      best = d;
      key = k;
    }
  }
  return key;
}

export function withSwaps(q: QuantizedImage, swaps: ColorSwaps): QuantizedImage {
  let changed = false;
  const bins = q.bins.map((bin) => {
    const own = bin.own ?? { color: bin.color, hex: bin.hex };
    const key = keyFor(own.hex, swaps);
    const hex = key === undefined ? own.hex : swaps[key];
    if (hex === bin.hex) return bin;
    changed = true;
    if (hex !== own.hex) return { ...bin, hex, color: hexToRgb(hex), own };
    const { own: _, ...rest } = bin;
    return { ...rest, ...own };
  });
  return changed ? { ...q, bins } : q;
}

// One row per colour of the picture, a black that prints two ways has two bins
export function colorRows(bins: PaletteBin[]): PaletteBin[][] {
  const rows = new Map<string, PaletteBin[]>();
  for (const bin of bins) {
    const { hex } = bin.own ?? bin;
    rows.set(hex, [...(rows.get(hex) ?? []), bin].sort((a, b) => b.weight - a.weight));
  }
  return [...rows.values()];
}

export function putSwap(swaps: ColorSwaps, own: string, hex: string | null): ColorSwaps {
  const old = keyFor(own, swaps);
  const next = Object.fromEntries(Object.entries(swaps).filter(([k]) => k !== old));
  if (hex && hex !== own) next[own] = hex;
  return next;
}
