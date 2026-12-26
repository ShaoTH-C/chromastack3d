import { linearToLab, rgbToLinear, type LAB } from '../color/conversion';
import { deltaE2000 } from '../color/deltaE';
import { hueCast } from '../color/hueCast';
import { filamentKM, layerRT } from '../color/km';
import { resolveTdRgb, type Filament, type Layer, type PrintSettings } from '../color/mixing';
import { litWhiteGain, resolveTdRgbT } from '../color/transmissive';
import { firstLayer } from '../slicer';

export const DEFAULT_COLOR_LAYERS = 6;

const PENALTY_PER_BAND = 0.1;
const PENALTY_PER_LAYER = 0.05;
const SHORTLIST_MIN = 24;

export interface StackInput {
  colors: Filament[];
  base: Filament | null;
  baseMm: number;
  settings: PrintSettings;
  level?: boolean;
}

export interface StackTable {
  size: number;
  l: Float32Array;
  a: Float32Array;
  b: Float32Array;
  c: Float32Array;
  penalty: Float32Array;
  layersOf(id: number): Layer[];
}

interface Shape {
  from: number;
  to: number;
  baseMm(n: number): number;
  layerMm(i: number, n: number): number;
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

function shapeOf(o: Omit<StackInput, 'colors'>, canColor: boolean): Shape {
  const { settings, level = false } = o;
  const step = settings.layerStep;
  const firstMm = firstLayer(settings.nozzle);
  const max = settings.colorLayers ?? DEFAULT_COLOR_LAYERS;
  const flipped = !!settings.printFlipped;
  const hasBase = !!o.base && o.baseMm > 0;
  const onPlate = (i: number, n: number) => (flipped ? i === n - 1 : !hasBase && i === 0);
  return {
    from: hasBase || !canColor ? 0 : level ? max : 1,
    to: canColor ? max : 0,
    layerMm: (i, n) => (onPlate(i, n) ? firstMm : step),
    baseMm: (n) => {
      if (!hasBase) return 0;
      if (level) return o.baseMm + (max - n) * step + (flipped && n === 0 ? firstMm - step : 0);
      if (!flipped || n > 0) return o.baseMm;
      return firstMm + Math.max(0, Math.floor((o.baseMm - firstMm) / step + 0.5 + 1e-9)) * step;
    },
  };
}

// Rows of [r, p, q, t] per channel, for a layer on a stack that reflects v and passes T:
//   v' = r + p*v / (1 - q*v)     T' = T*t / (1 - q*v)
function layerOptics(f: Filament, mm: number, s: PrintSettings): number[] {
  if (s.model === 'kubelkaMunk') {
    const { k, s: sc } = filamentKM(f);
    return [0, 1, 2].flatMap((ch) => {
      const { r, t } = layerRT(k[ch], sc[ch], mm);
      return [r, t * t, r, t];
    });
  }
  const backlit = s.viewingMode === 'transmissive';
  const td = backlit ? resolveTdRgbT(f) : resolveTdRgb(f);
  const lin = rgbToLinear(f.color);
  return [lin.r, lin.g, lin.b].flatMap((v, ch) => {
    const t = Math.pow(Math.max(v, 1e-6), mm / td[ch]);
    return backlit ? [0, 0, 0, t] : [v * (1 - t), t, 0, t];
  });
}

function addLayer(from: Float64Array, at: number, o: number[], to: Float64Array, w: number) {
  for (let ch = 0; ch < 3; ch++) {
    const v = from[at + ch];
    const k = 1 / (1 - o[ch * 4 + 2] * v);
    to[w + ch] = o[ch * 4] + o[ch * 4 + 1] * v * k;
    to[w + 3 + ch] = from[at + 3 + ch] * o[ch * 4 + 3] * k;
  }
}

export function withLitWhite(o: Omit<StackInput, 'colors'>): PrintSettings {
  const { settings, base } = o;
  if (settings.viewingMode !== 'transmissive' || settings.litWhite) return settings;
  const mm = shapeOf(o, true).baseMm(0);
  return { ...settings, litWhite: { filamentId: base && mm > 0 ? base.id : null, mm } };
}

export function buildStackTable(o: StackInput): StackTable {
  const { colors, base, settings } = o;
  const bottoms = colors.filter((f) => o.baseMm <= 0 || f.id !== base?.id);
  const shape = shapeOf(o, bottoms.length > 0);
  const backlit = settings.viewingMode === 'transmissive';

  const starts: number[] = [];
  let size = 0;
  for (let n = shape.from; n <= shape.to; n++) {
    starts.push(size);
    size += n === 0 ? 1 : bottoms.length * colors.length ** (n - 1);
  }
  const table = {
    l: new Float32Array(size),
    a: new Float32Array(size),
    b: new Float32Array(size),
    c: new Float32Array(size),
    penalty: new Float32Array(size),
  };

  const bare = rgbToLinear(settings.base);
  const lamp = rgbToLinear(settings.illuminant ?? { r: 1, g: 1, b: 1 });
  const white = withLitWhite(o).litWhite;
  const whiteSpool = white && [base, ...colors].find((f) => f?.id === white.filamentId);
  const gain = white && settings.model === 'kubelkaMunk' ? litWhiteGain(whiteSpool, white.mm) : [1, 1, 1];
  const light = [lamp.r * gain[0], lamp.g * gain[1], lamp.b * gain[2]];

  for (let n = shape.from; n <= shape.to; n++) {
    let rows = new Float64Array(backlit ? [0, 0, 0, 1, 1, 1] : [bare.r, bare.g, bare.b, 1, 1, 1]);
    if (base && shape.baseMm(n) > 0) {
      addLayer(rows.slice(), 0, layerOptics(base, shape.baseMm(n), settings), rows, 0);
    }
    let last = new Int16Array([-1]);
    let bands = new Uint8Array([0]);
    for (let i = 0; i < n; i++) {
      const spools = i === 0 ? bottoms : colors;
      const optics = spools.map((f) => layerOptics(f, shape.layerMm(i, n), settings));
      const index = spools.map((f) => colors.indexOf(f));
      const count = last.length * spools.length;
      const nextRows = new Float64Array(count * 6);
      const nextLast = new Int16Array(count);
      const nextBands = new Uint8Array(count);
      for (let p = 0, w = 0; p < last.length; p++) {
        for (let f = 0; f < spools.length; f++, w++) {
          addLayer(rows, p * 6, optics[f], nextRows, w * 6);
          nextLast[w] = index[f];
          nextBands[w] = bands[p] + (index[f] === last[p] ? 0 : 1);
        }
      }
      rows = nextRows;
      last = nextLast;
      bands = nextBands;
    }
    const start = starts[n - shape.from];
    for (let p = 0; p < last.length; p++) {
      const at = p * 6;
      const lab = backlit
        ? linearToLab(rows[at + 3] * light[0], rows[at + 4] * light[1], rows[at + 5] * light[2])
        : linearToLab(rows[at], rows[at + 1], rows[at + 2]);
      table.l[start + p] = lab.l;
      table.a[start + p] = lab.a;
      table.b[start + p] = lab.b;
      table.c[start + p] = Math.hypot(lab.a, lab.b);
      table.penalty[start + p] = PENALTY_PER_BAND * bands[p] + PENALTY_PER_LAYER * n;
    }
  }

  const layersOf = (id: number): Layer[] => {
    let at = starts.length - 1;
    while (starts[at] > id) at--;
    const n = shape.from + at;
    let code = id - starts[at];
    const picks: Filament[] = [];
    for (let i = n - 1; i > 0; i--) {
      picks[i] = colors[code % colors.length];
      code = Math.floor(code / colors.length);
    }
    if (n > 0) picks[0] = bottoms[code];

    const layers: Layer[] = [];
    if (base && shape.baseMm(n) > 0) {
      layers.push({ filamentId: base.id, thickness: round6(shape.baseMm(n)) });
    }
    picks.forEach((f, i) => {
      const mm = shape.layerMm(i, n);
      const top = layers[layers.length - 1];
      if (top?.filamentId === f.id) top.thickness = round6(top.thickness + mm);
      else layers.push({ filamentId: f.id, thickness: mm });
    });
    return layers;
  };

  return { size, ...table, layersOf };
}

// stacks near an unreachable target lie on the gamut's surface, hence size^(2/3)
export function shortlistFor(size: number): number {
  return Math.max(SHORTLIST_MIN, Math.round(0.3 * Math.cbrt(size) ** 2));
}

export function nearestStack(
  t: StackTable,
  target: LAB,
  shortlist = shortlistFor(t.size),
  cast = hueCast(target),
): { id: number; score: number } {
  // ΔE94 with the lightness weight of ΔE2000
  const c0 = Math.hypot(target.a, target.b);
  const dl50 = (target.l - 50) * (target.l - 50);
  const wl = 1 / (1 + (0.015 * dl50) / Math.sqrt(20 + dl50));
  const wc = 1 / (1 + 0.045 * c0);
  const wh = 1 / (1 + 0.015 * c0);
  const cap = Math.min(shortlist, t.size);
  const ids = new Int32Array(cap);
  const scores = new Float64Array(cap);
  let count = 0;
  for (let i = 0; i < t.size; i++) {
    const dl = (t.l[i] - target.l) * wl;
    const da = t.a[i] - target.a;
    const db = t.b[i] - target.b;
    const dc = t.c[i] - c0;
    const dh2 = Math.max(0, da * da + db * db - dc * dc);
    let s = Math.sqrt(dl * dl + dc * dc * wc * wc + dh2 * wh * wh) + t.penalty[i];
    if (count === cap && s >= scores[0]) continue;
    s += cast(t.l[i], t.a[i], t.b[i]);
    let at: number;
    if (count < cap) {
      at = count++;
      while (at > 0) {
        const up = (at - 1) >> 1;
        if (scores[up] >= s) break;
        scores[at] = scores[up];
        ids[at] = ids[up];
        at = up;
      }
    } else {
      if (s >= scores[0]) continue;
      at = 0;
      for (;;) {
        let kid = 2 * at + 1;
        if (kid >= cap) break;
        if (kid + 1 < cap && scores[kid + 1] > scores[kid]) kid++;
        if (scores[kid] <= s) break;
        scores[at] = scores[kid];
        ids[at] = ids[kid];
        at = kid;
      }
    }
    scores[at] = s;
    ids[at] = i;
  }
  const order = Array.from({ length: count }, (_, k) => k).sort((x, y) => scores[x] - scores[y] || ids[x] - ids[y]);
  let best = { id: 0, score: Infinity };
  for (const k of order) {
    const id = ids[k];
    const lab = { l: t.l[id], a: t.a[id], b: t.b[id] };
    const score = deltaE2000(lab, target) + cast(lab.l, lab.a, lab.b) + t.penalty[id];
    if (score < best.score) best = { id, score };
  }
  return best;
}
