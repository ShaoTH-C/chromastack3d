import { rgbToLinear } from '../color/conversion';
import { filamentKM, layerRT, overlay } from '../color/km';
import type { Filament, Layer } from '../color/mixing';
import type { Printer } from '../export/bambuProject';
import { planPrint, printMinutes, PURGE_GRAMS_PER_CHANGE, snapBaseThickness, type PrintPlan } from '../export/printPlan';
import { fmt, writeBambu3mf, type PackagePart, type XmlWrite } from '../export/threeMf';
import { DEFAULT_NOZZLE, firstLayer, flatStep, type Material } from '../slicer';

export const CARD_VERSION = 1;
export const STACK_LAYERS = 5;
export const PATCH_MM = 8;
export const GAP_MM = 3;
export const MARGIN_MM = 4;
export const RING_MM = 1.6;
const DOT_MM = 2.4;
export const BACKING = 0.85;

// W = base, letters = the other spools
const SINGLES = ['WWWWA', 'WWWAA', 'WWAAA', 'WAAAA', 'WWAAW', 'WAAWW', 'WWWAW'];
const PAIRS = ['WWWAB', 'WWAAB', 'WWABB', 'WAABB', 'WAAAB', 'WABBB'];
const TRIPLES = ['WWABC', 'WABCC', 'WABBC', 'WAABC'];
const ALONE = ['WAAAW', 'WWAWW', 'AAAAA'];

export interface CardSpec {
  v: number;
  slots: (string | null)[];
  baseId: string;
  mark: string[];
  // absent = 0.4
  nozzle?: number;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface CardPatch extends Rect {
  col: number;
  row: number;
  stack: string[];
}

export interface CardFinder extends Rect {
  cx: number;
  cy: number;
  dot: boolean;
}

// mm from the top left, y down
export interface CardLayout {
  spec: CardSpec;
  cols: number;
  rows: number;
  width: number;
  height: number;
  patches: CardPatch[];
  finders: CardFinder[];
}

type Lookup = Map<string, Filament>;

export interface CardMm {
  baseMm: number;
  layerMm: number;
}

export function cardMm(nozzle?: number): CardMm {
  const layerMm = flatStep(nozzle);
  return { baseMm: snapBaseThickness(0.84, layerMm, false, firstLayer(nozzle)), layerMm };
}

const STOCK_MM = cardMm();

export function cardColors(spec: CardSpec): string[] {
  const seen = new Set<string>([spec.baseId]);
  const out: string[] = [];
  for (const id of spec.slots) {
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function makeCardSpec(
  slots: (string | null)[],
  baseId: string | null,
  filaments: Lookup,
  nozzle = DEFAULT_NOZZLE,
): CardSpec | null {
  if (!baseId || !slots.includes(baseId) || !filaments.has(baseId)) return null;
  const spec: CardSpec = { v: CARD_VERSION, slots: slots.slice(0, 4), baseId, mark: [] };
  const colors = cardColors(spec).filter((id) => filaments.has(id));
  if (colors.length === 0) return null;
  spec.slots = spec.slots.map((id) => (id && filaments.has(id) ? id : null));
  spec.mark = darkestStack(baseId, colors, filaments);
  if (nozzle !== DEFAULT_NOZZLE) spec.nozzle = nozzle;
  return spec;
}

export type CardTrouble = 'darkBase' | 'paleMarks';

export function cardTrouble(spec: CardSpec, filaments: Lookup): CardTrouble | null {
  const blank = new Array<string>(STACK_LAYERS).fill(spec.baseId);
  const base = Math.min(...stackReflectance(blank, spec.baseId, filaments));
  if (base < 0.5) return 'darkBase';
  // the finder takes marks under a third of white, leave some room
  const mark = Math.min(...stackReflectance(spec.mark, spec.baseId, filaments));
  return mark > 0.25 * base ? 'paleMarks' : null;
}

export function stackReflectance(
  stack: string[],
  baseId: string,
  filaments: Lookup,
  backing = BACKING,
  { baseMm, layerMm } = STOCK_MM,
): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  const ids = [baseId, ...stack];
  for (let c = 0; c < 3; c++) {
    let r = backing;
    let i = 0;
    while (i < ids.length) {
      let j = i + 1;
      while (j < ids.length && ids[j] === ids[i]) j++;
      const f = filaments.get(ids[i]);
      if (f) {
        const km = filamentKM(f);
        const mm = (j - i) * layerMm + (i === 0 ? baseMm - layerMm : 0);
        r = overlay(layerRT(km.k[c], km.s[c], mm), r);
      }
      i = j;
    }
    out[c] = r;
  }
  return out;
}

const luminance = (c: [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

function darkestStack(baseId: string, colors: string[], filaments: Lookup): string[] {
  let best: string[] = [];
  let bestY = Infinity;
  const n = colors.length;
  const depth = STACK_LAYERS - 1;
  for (let code = 0; code < n ** depth; code++) {
    const stack = [baseId];
    for (let i = 0, c = code; i < depth; i++, c = Math.floor(c / n)) stack.push(colors[c % n]);
    const y = luminance(stackReflectance(stack, baseId, filaments));
    if (y < bestY - 1e-9) {
      bestY = y;
      best = stack;
    }
  }
  return best;
}

function arrangements(pool: string[], k: number): string[][] {
  if (k === 0) return [[]];
  return pool.flatMap((id) =>
    arrangements(pool.filter((p) => p !== id), k - 1).map((rest) => [id, ...rest]),
  );
}

function cardStacks(spec: CardSpec): string[][] {
  const colors = cardColors(spec);
  const fill = (tpl: string, pick: string[]) =>
    [...tpl].map((ch) => (ch === 'W' ? spec.baseId : pick[ch.charCodeAt(0) - 65]));
  const out: string[][] = [];
  const singles = colors.length === 1 ? [...SINGLES, ...ALONE] : SINGLES;
  for (const id of colors) for (const tpl of singles) out.push(fill(tpl, [id]));
  if (colors.length === 2) {
    for (const tpl of PAIRS) for (const pick of arrangements(colors, 2)) out.push(fill(tpl, pick));
  }
  if (colors.length >= 3) {
    for (const tpl of TRIPLES) for (const pick of arrangements(colors, 3)) out.push(fill(tpl, pick));
  }
  return out;
}

export function layoutCard(spec: CardSpec): CardLayout {
  const stacks = cardStacks(spec);
  const rows = stacks.length > 12 ? 5 : 3;
  const cols = Math.ceil((stacks.length + 4) / rows);
  const pitch = PATCH_MM + GAP_MM;
  const width = 2 * MARGIN_MM + cols * pitch - GAP_MM;
  const height = 2 * MARGIN_MM + rows * pitch - GAP_MM;
  const cell = (col: number, row: number): Rect => {
    const x0 = MARGIN_MM + col * pitch;
    const y0 = MARGIN_MM + row * pitch;
    return { x0, y0, x1: x0 + PATCH_MM, y1: y0 + PATCH_MM };
  };
  const corners = [
    [0, 0],
    [cols - 1, 0],
    [cols - 1, rows - 1],
    [0, rows - 1],
  ];
  const finders = corners.map(([col, row], i) => {
    const r = cell(col, row);
    return { ...r, cx: (r.x0 + r.x1) / 2, cy: (r.y0 + r.y1) / 2, dot: i !== 0 };
  });
  const patches: CardPatch[] = [];
  let next = 0;
  for (let row = 0; row < rows && next < stacks.length; row++) {
    for (let col = 0; col < cols && next < stacks.length; col++) {
      if (corners.some(([c, r]) => c === col && r === row)) continue;
      patches.push({ ...cell(col, row), col, row, stack: stacks[next++] });
    }
  }
  return { spec, cols, rows, width, height, patches, finders };
}

interface Feature extends Rect {
  stack: string[];
}

function features(layout: CardLayout): Feature[] {
  const out: Feature[] = layout.patches.map((p) => ({ x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, stack: p.stack }));
  const stack = layout.spec.mark;
  for (const f of layout.finders) {
    out.push(
      { x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y0 + RING_MM, stack },
      { x0: f.x0, y0: f.y1 - RING_MM, x1: f.x1, y1: f.y1, stack },
      { x0: f.x0, y0: f.y0 + RING_MM, x1: f.x0 + RING_MM, y1: f.y1 - RING_MM, stack },
      { x0: f.x1 - RING_MM, y0: f.y0 + RING_MM, x1: f.x1, y1: f.y1 - RING_MM, stack },
    );
    if (f.dot) {
      const h = DOT_MM / 2;
      out.push({ x0: f.cx - h, y0: f.cy - h, x1: f.cx + h, y1: f.cy + h, stack });
    }
  }
  return out;
}

export function markRects(layout: CardLayout): Rect[] {
  return features(layout).slice(layout.patches.length);
}

interface Box extends Rect {
  z0: number;
  z1: number;
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

export function cardBoxes(layout: CardLayout): Map<string, Box[]> {
  const feats = features(layout);
  const xs = [...new Set([0, layout.width, ...feats.flatMap((f) => [f.x0, f.x1])].map(round4))].sort((a, b) => a - b);
  const ys = [...new Set([0, layout.height, ...feats.flatMap((f) => [f.y0, f.y1])].map(round4))].sort((a, b) => a - b);
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const owner = new Int32Array(nx * ny).fill(-1);
  feats.forEach((f, i) => {
    const gx0 = xs.indexOf(round4(f.x0));
    const gx1 = xs.indexOf(round4(f.x1));
    const gy0 = ys.indexOf(round4(f.y0));
    const gy1 = ys.indexOf(round4(f.y1));
    for (let gy = gy0; gy < gy1; gy++) for (let gx = gx0; gx < gx1; gx++) owner[gy * nx + gx] = i;
  });
  const { baseId, nozzle } = layout.spec;
  const { baseMm, layerMm } = cardMm(nozzle);
  const layerZ = (i: number) => round4(baseMm + i * layerMm);
  const out = new Map<string, Box[]>();
  const push = (id: string, b: Box) => {
    const list = out.get(id);
    if (list) list.push(b);
    else out.set(id, [b]);
  };
  const flipY = (b: Box): Box => ({ ...b, y0: round4(layout.height - b.y1), y1: round4(layout.height - b.y0) });
  push(baseId, { x0: 0, y0: 0, x1: layout.width, y1: layout.height, z0: 0, z1: baseMm });
  for (let l = 0; l < STACK_LAYERS; l++) {
    const idAt = (gx: number, gy: number) => {
      const o = owner[gy * nx + gx];
      return o < 0 ? baseId : feats[o].stack[l];
    };
    let open = new Map<string, Box>();
    for (let gy = 0; gy < ny; gy++) {
      const now = new Map<string, Box>();
      for (let gx = 0; gx < nx; ) {
        const id = idAt(gx, gy);
        let end = gx + 1;
        while (end < nx && idAt(end, gy) === id) end++;
        const key = `${id}|${gx}|${end}`;
        const above = open.get(key);
        if (above) {
          above.y1 = ys[gy + 1];
          now.set(key, above);
        } else {
          const b = { x0: xs[gx], x1: xs[end], y0: ys[gy], y1: ys[gy + 1], z0: layerZ(l), z1: layerZ(l + 1) };
          push(id, b);
          now.set(key, b);
        }
        gx = end;
      }
      open = now;
    }
  }
  for (const [id, list] of out) out.set(id, list.map(flipY));
  return out;
}

const BOX_TRIS = [
  0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
  1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
];

function boxPart(name: string, extruder: number, boxes: Box[]): PackagePart {
  return {
    name: `Part_${name}`,
    label: name,
    extruder,
    vertices: (write: XmlWrite) => {
      for (const b of boxes) {
        for (const z of [b.z0, b.z1]) {
          for (const [x, y] of [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]) {
            write(`<vertex x="${fmt(x)}" y="${fmt(y)}" z="${fmt(z)}"/>`);
          }
        }
      }
    },
    triangles: (write: XmlWrite) => {
      boxes.forEach((_, k) => {
        for (let t = 0; t < BOX_TRIS.length; t += 3) {
          write(`<triangle v1="${k * 8 + BOX_TRIS[t]}" v2="${k * 8 + BOX_TRIS[t + 1]}" v3="${k * 8 + BOX_TRIS[t + 2]}"/>`);
        }
      });
    },
  };
}

function column(stack: string[], baseId: string, { baseMm, layerMm }: CardMm): Layer[] {
  const layers: Layer[] = [{ filamentId: baseId, thickness: baseMm }];
  for (const id of stack) {
    const last = layers[layers.length - 1];
    if (last.filamentId === id) last.thickness = round4(last.thickness + layerMm);
    else layers.push({ filamentId: id, thickness: layerMm });
  }
  return layers;
}

export function planCard(layout: CardLayout, filaments: Lookup): PrintPlan {
  const { spec } = layout;
  const mm = cardMm(spec.nozzle);
  const blank = new Array<string>(STACK_LAYERS).fill(spec.baseId);
  const stacks = [blank, spec.mark, ...layout.patches.map((p) => p.stack)];
  return planPrint({
    stacks: stacks.map((s) => ({ layers: column(s, spec.baseId, mm), cells: 1 })),
    amsSlots: spec.slots,
    baseFilamentId: spec.baseId,
    filaments,
    settings: {
      base: rgbToLinear({ r: 1, g: 1, b: 1 }),
      layerStep: mm.layerMm,
      nozzle: spec.nozzle,
      model: 'kubelkaMunk',
    },
  });
}

export function buildCard3mf(
  layout: CardLayout,
  filaments: Lookup,
  printer: Printer | null = null,
  material?: Material,
): { bytes: Uint8Array; plan: PrintPlan } {
  const plan = planCard(layout, filaments);
  const boxes = cardBoxes(layout);
  const parts = [...boxes]
    .map(([id, list]) => boxPart(filaments.get(id)?.name ?? id, plan.extruderOf[id], list))
    .sort((a, b) => a.extruder - b.extruder);
  const project = printer && {
    printer,
    material,
    filaments: layout.spec.slots.map((id) => (id && filaments.get(id)) || null),
    footprint: { x0: 0, x1: layout.width, y0: 0, y1: layout.height },
  };
  return { bytes: writeBambu3mf('ChromaStack3D Calibration Card', parts, plan, { project }), plan };
}

export function cardEstimate(
  layout: CardLayout,
  plan: PrintPlan,
  material?: Material,
): { minutes: number; grams: number } {
  const { baseMm, layerMm } = cardMm(layout.spec.nozzle);
  const cm3 = (layout.width * layout.height * (baseMm + STACK_LAYERS * layerMm)) / 1000;
  const seamMm = layout.patches.reduce(
    (s, p) => s + 4 * (p.x1 - p.x0) * p.stack.filter((id) => id !== layout.spec.baseId).length,
    0,
  );
  return {
    minutes: printMinutes(cm3, layerMm, plan.toolChanges, seamMm / 1000, plan.nozzle, material),
    grams: cm3 * 1.24 + plan.toolChanges * PURGE_GRAMS_PER_CHANGE,
  };
}
