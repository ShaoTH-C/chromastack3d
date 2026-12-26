import type { Layer } from './color/mixing';
import { firstLayer } from './slicer';

export interface StackGrid {
  step: number;
  nozzle?: number;
  printFlipped: boolean;
  hasBase: boolean;
}

export const MAX_BAND_LAYERS = 25;

interface Band {
  id: string;
  n: number;
  mm?: number;
}

const onPlate = (count: number, g: StackGrid) => (g.printFlipped ? count - 1 : 0);

export function bandLayers(layers: Layer[], i: number, g: StackGrid): number {
  const mm = layers[i].thickness;
  if (i !== onPlate(layers.length, g)) return Math.max(1, Math.round(mm / g.step));
  return 1 + Math.max(0, Math.round((mm - firstLayer(g.nozzle)) / g.step));
}

export function resizeBand(layers: Layer[], i: number, delta: number, g: StackGrid): Layer[] {
  const bands = toBands(layers, g);
  bands[i].n = Math.min(MAX_BAND_LAYERS, bands[i].n + delta);
  return toLayers(bands.filter((b) => b.n > 0), g);
}

export function moveBand(layers: Layer[], i: number, dir: 1 | -1, g: StackGrid): Layer[] {
  const j = i + dir;
  const lowest = g.hasBase ? 1 : 0;
  if (Math.min(i, j) < lowest || Math.max(i, j) >= layers.length) return layers;
  const bands = toBands(layers, g);
  [bands[i], bands[j]] = [bands[j], bands[i]];
  return toLayers(bands, g);
}

export function addLayer(layers: Layer[], filamentId: string, g: StackGrid): Layer[] {
  return toLayers([...toBands(layers, g), { id: filamentId, n: 1 }], g);
}

function toBands(layers: Layer[], g: StackGrid): Band[] {
  return layers.map((l, i) => ({
    id: l.filamentId,
    n: bandLayers(layers, i, g),
    ...(i === 0 && g.hasBase ? { mm: l.thickness } : {}),
  }));
}

export function sameStack(a: Layer[], b: Layer[]): boolean {
  return (
    a.length === b.length &&
    a.every((l, i) => l.filamentId === b[i].filamentId && Math.abs(l.thickness - b[i].thickness) < 1e-6)
  );
}

function toLayers(bands: Band[], g: StackGrid): Layer[] {
  const merged: Band[] = [];
  for (const b of bands) {
    const below = merged[merged.length - 1];
    if (below && below.id === b.id && below.mm === undefined) {
      below.n = Math.min(MAX_BAND_LAYERS, below.n + b.n);
    } else merged.push({ ...b });
  }
  const first = onPlate(merged.length, g);
  return merged.map((b, i) => {
    let mm = i === first ? firstLayer(g.nozzle) + (b.n - 1) * g.step : b.n * g.step;
    if (b.mm !== undefined) {
      // halves go down, 0.92 has to come back as 0.88
      const whole = Math.max(1, Math.ceil(b.mm / g.step - 0.5 - 1e-9));
      mm = g.printFlipped && merged.length > 1 ? whole * g.step : b.mm;
    }
    return { filamentId: b.id, thickness: Math.round(mm * 1e4) / 1e4 };
  });
}
