import { rgbToLab } from '../color/conversion';
import type { Filament, Layer, PrintSettings } from '../color/mixing';
import type { HeightMap } from '../image/contract';
import { DEFAULT_MATERIAL, DEFAULT_NOZZLE, firstLayer, flatStep, layerSteps, lineWidth, type Material } from '../slicer';

// measured with the Bambu CLI, X1C + AMS, PLA
export const PURGE_GRAMS_PER_CHANGE = 0.55;

interface Pace {
  // mm³/s Bambu allows
  flow: number;
  // minutes per filament change: the purge alone, flat prints, models
  purge: number;
  swap: number;
  meshSwap: number;
  // minutes per metre
  seam: number;
}

// fitted to P1S slices from Studio 02.06
const PACE: Record<number, Pace> = {
  0.2: { flow: 2, purge: 5.6, swap: 7.3, meshSwap: 6.2, seam: 1.85 },
  0.4: { flow: 21, purge: 1.5, swap: 2.6, meshSwap: 2.12, seam: 1.85 },
  0.6: { flow: 21, purge: 1.4, swap: 2.2, meshSwap: 2, seam: 1 },
  0.8: { flow: 21, purge: 1.4, swap: 2.2, meshSwap: 2, seam: 1 },
};
// half the flow of PLA through the small nozzle, the same through the others
const PETG_02: Pace = { flow: 1, purge: 9.3, swap: 10.5, meshSwap: 10.8, seam: 1.85 };
const FILL_MM_PER_S = 147;

export const paceOf = (nozzle = DEFAULT_NOZZLE, material = DEFAULT_MATERIAL): Pace =>
  material === 'PETG' && nozzle === 0.2 ? PETG_02 : PACE[nozzle];

export function printMinutes(
  cm3: number,
  layerMm: number,
  swaps: number,
  seamM = 0,
  nozzle?: number,
  material?: Material,
): number {
  const { flow, swap, seam } = paceOf(nozzle, material);
  const mm3PerS = Math.min(flow, lineWidth(nozzle) * layerMm * FILL_MM_PER_S);
  return 9 + (cm3 * 1000) / mm3PerS / 60 + swap * swaps + seam * seamM;
}

export type ExportIssueCode =
  | 'filamentNotInAms'
  | 'whiteCapNoWhite'
  | 'emptyColumns'
  | 'offLayerGrid'
  | 'capOnViewFace';

export interface ExportIssue {
  code: ExportIssueCode;
  severity: 'error' | 'warn';
  filamentId?: string;
  extruder?: number;
  count?: number;
}

export type OffGridCause = 'layerStep' | 'base' | 'band' | 'firstBand';

export interface OffGridIssue extends ExportIssue {
  code: 'offLayerGrid';
  cause: OffGridCause;
}

export function isOffGridIssue(issue: ExportIssue): issue is OffGridIssue {
  return issue.code === 'offLayerGrid' && 'cause' in issue;
}

export type ExtruderRole = 'base' | 'color' | 'cap';

export interface ExtruderSlot {
  extruder: number;
  filamentId: string;
  inAms: boolean;
  roles: ExtruderRole[];
}

export interface PrintPlan {
  extruders: ExtruderSlot[];
  extruderOf: Record<string, number>;
  capFilamentId: string | null;
  issues: ExportIssue[];
  nozzle: number;
  layerHeight: number;
  firstLayerHeight: number;
  sparseInfillPercent: number;
  toolChanges: number;
  purgeGrams: number;
  purgeMinutes: number;
  maxHeight: number;
  minutes?: number;
}

export interface PlanInput {
  stacks: { layers: Layer[]; cells: number }[];
  seams?: { a: number; b: number; mm: number }[];
  cellMm2?: number;
  amsSlots: (string | null)[];
  baseFilamentId: string | null;
  filaments: Map<string, Filament>;
  settings: PrintSettings;
  material?: Material;
}

export interface PrintedBand {
  filamentId: string;
  role: ExtruderRole;
  zLow: number;
  zHigh: number;
}

export interface ColumnOptions {
  baseFilamentId: string | null;
  printFlipped?: boolean;
  capFilamentId?: string | null;
  capMm?: number;
}

const ROLES: ExtruderRole[] = ['base', 'color', 'cap'];

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

// 1e-9 or float noise decides ties like 0.6 / 0.08
const roundUp = (x: number) => Math.floor(x + 0.5 + 1e-9);
const roundDown = (x: number) => Math.ceil(x - 0.5 - 1e-9);

// ties go down upright and up face-down, or toggling the flip creeps up
export function snapBaseThickness(
  mm: number,
  layerStep: number,
  printFlipped = false,
  firstMm = firstLayer(),
): number {
  const step = layerStep > 0 ? layerStep : flatStep();
  if (printFlipped) {
    const kMin = Math.ceil(firstMm / step - 1e-9);
    return round6(Math.max(kMin, roundUp(mm / step)) * step);
  }
  return round6(firstMm + Math.max(0, roundDown((mm - firstMm) / step)) * step);
}

export function snapCapThickness(mm: number, layerStep: number): number {
  const step = layerStep > 0 ? layerStep : flatStep();
  return round6(Math.max(1, roundUp(mm / step)) * step);
}

export function isOnLayerGrid(z: number, layerStep: number, firstMm = firstLayer()): boolean {
  if (Math.abs(z) < 1e-6) return true;
  const k = (z - firstMm) / layerStep;
  return k > -1e-6 && Math.abs(k - Math.round(k)) < 1e-4;
}

function isMultipleOf(t: number, step: number): boolean {
  const k = t / step;
  return Math.abs(k - Math.round(k)) < 1e-4;
}

export function capThickness(o: Pick<PrintSettings, 'addWhiteTop' | 'whiteTopThickness'>): number {
  return o.addWhiteTop ? Math.max(0, o.whiteTopThickness ?? 0.4) : 0;
}

export function printedColumn(layers: Layer[], o: ColumnOptions): PrintedBand[] {
  const src: { l: Layer; role: ExtruderRole }[] = [];
  layers.forEach((l, i) => {
    if (l.thickness > 0) src.push({ l, role: i === 0 && l.filamentId === o.baseFilamentId ? 'base' : 'color' });
  });
  if (o.printFlipped) src.reverse();
  const out: PrintedBand[] = [];
  let z = 0;
  for (const { l, role } of src) {
    const top = round6(z + l.thickness);
    out.push({ filamentId: l.filamentId, role, zLow: z, zHigh: top });
    z = top;
  }
  const capMm = o.capMm ?? 0;
  if (out.length > 0 && o.capFilamentId && capMm > 0) {
    out.push({ filamentId: o.capFilamentId, role: 'cap', zLow: z, zHigh: round6(z + capMm) });
  }
  return out;
}

export function columnOnGrid(layers: Layer[], o: ColumnOptions, layerStep: number, nozzle?: number): boolean {
  const bands = printedColumn(layers, o);
  // face-down base only, just its back face ends off the grid
  if (o.printFlipped && bands[0]?.role === 'base') return true;
  return bands.every((b) => isOnLayerGrid(b.zHigh, layerStep, firstLayer(nozzle)));
}

export function stacksFromHeightMap(hm: HeightMap): PlanInput['stacks'] {
  const counts = new Uint32Array(65536);
  for (let i = 0; i < hm.width * hm.height; i++) {
    if (!hm.alphaMask || hm.alphaMask[i]) counts[hm.pixelToBin[i]]++;
  }
  const stacks: PlanInput['stacks'] = [];
  counts.forEach((cells, bin) => {
    if (cells > 0) stacks.push({ layers: hm.binRecipes.get(`bin_${bin}`)?.layers ?? [], cells });
  });
  return stacks;
}

export function seamsFromHeightMap(hm: HeightMap): NonNullable<PlanInput['seams']> {
  const { width: W, height: H, pixelToBin, alphaMask } = hm;
  const index = new Int32Array(65536).fill(-1);
  for (let i = 0; i < W * H; i++) if (!alphaMask || alphaMask[i]) index[pixelToBin[i]] = 0;
  let n = 0;
  index.forEach((seen, bin) => {
    if (seen === 0) index[bin] = n++;
  });
  const steps = new Uint32Array(n * n);
  const count = (i: number, j: number) => {
    if (pixelToBin[i] === pixelToBin[j] || (alphaMask && !(alphaMask[i] && alphaMask[j]))) return;
    const a = index[pixelToBin[i]];
    const b = index[pixelToBin[j]];
    steps[Math.min(a, b) * n + Math.max(a, b)]++;
  };
  for (let y = 0, i = 0; y < H; y++) {
    for (let x = 0; x < W; x++, i++) {
      if (x + 1 < W) count(i, i + 1);
      if (y + 1 < H) count(i, i + W);
    }
  }
  // a line at any angle is pi / 4 of its staircase
  const mm = (hm.physicalWidth / W) * (Math.PI / 4);
  const out: NonNullable<PlanInput['seams']> = [];
  steps.forEach((k, i) => {
    if (k > 0) out.push({ a: Math.floor(i / n), b: i % n, mm: k * mm });
  });
  return out;
}

function unlike(a: PrintedBand[], b: PrintedBand[]): number {
  let mm = 0;
  let z = 0;
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    const top = Math.min(a[i]?.zHigh ?? Infinity, b[j]?.zHigh ?? Infinity);
    if (a[i]?.filamentId !== b[j]?.filamentId) mm += top - z;
    z = top;
    if (a[i]?.zHigh === top) i++;
    if (b[j]?.zHigh === top) j++;
  }
  return mm;
}

function whiteLightness(f: Filament | undefined): number | null {
  if (!f) return null;
  const { l, a, b } = rgbToLab(f.color);
  return l >= 85 && Math.hypot(a, b) <= 10 ? l : null;
}

function pickCapFilament(input: PlanInput): string | null {
  const { baseFilamentId, amsSlots, filaments } = input;
  if (baseFilamentId && whiteLightness(filaments.get(baseFilamentId)) !== null) return baseFilamentId;
  let best: string | null = null;
  let bestL = -Infinity;
  for (const id of amsSlots) {
    const l = id ? whiteLightness(filaments.get(id)) : null;
    if (id && l !== null && l > bestL) {
      best = id;
      bestL = l;
    }
  }
  return best;
}

export function planPrint(input: PlanInput): PrintPlan {
  const { amsSlots, baseFilamentId, settings, material } = input;
  const nozzle = settings.nozzle ?? DEFAULT_NOZZLE;
  const step = settings.layerStep > 0 ? settings.layerStep : flatStep(nozzle);
  const capMm = capThickness(settings);
  const capFilamentId = capMm > 0 ? pickCapFilament(input) : null;
  const all = input.stacks.map((s) => ({
    cells: s.cells,
    bands: printedColumn(s.layers, {
      baseFilamentId,
      printFlipped: settings.printFlipped,
      capFilamentId,
      capMm,
    }),
  }));
  const columns = all.filter((s) => s.cells > 0);

  const roles = new Map<string, Set<ExtruderRole>>();
  for (const c of columns) {
    for (const b of c.bands) {
      const r = roles.get(b.filamentId) ?? new Set<ExtruderRole>();
      r.add(b.role);
      roles.set(b.filamentId, r);
    }
  }

  const extruderOf: Record<string, number> = {};
  amsSlots.forEach((id, i) => {
    if (id && !(id in extruderOf)) extruderOf[id] = i + 1;
  });
  const issues: ExportIssue[] = [];
  const rank = (id: string) => {
    const r = roles.get(id);
    return r?.has('base') ? 0 : r?.has('cap') ? 1 : 2;
  };
  const outside = [...roles.keys()]
    .filter((id) => !(id in extruderOf))
    .sort((a, b) => rank(a) - rank(b));
  let next = Math.max(4, amsSlots.length) + 1;
  for (const id of outside) {
    extruderOf[id] = next;
    issues.push({ code: 'filamentNotInAms', severity: 'error', filamentId: id, extruder: next });
    next++;
  }
  const extruders: ExtruderSlot[] = [...roles]
    .map(([id, r]) => ({
      extruder: extruderOf[id],
      filamentId: id,
      inAms: amsSlots.includes(id),
      roles: ROLES.filter((role) => r.has(role)),
    }))
    .sort((a, b) => a.extruder - b.extruder);

  if (capMm > 0 && !capFilamentId) issues.push({ code: 'whiteCapNoWhite', severity: 'error' });
  if (capFilamentId && roles.get(capFilamentId)?.has('cap') && !settings.printFlipped) {
    issues.push({ code: 'capOnViewFace', severity: 'warn' });
  }

  const empty = columns.reduce((n, c) => (c.bands.length > 0 ? n : n + c.cells), 0);
  if (empty > 0) issues.push({ code: 'emptyColumns', severity: 'warn', count: empty });

  issues.push(...offGridIssues(columns, step, nozzle, extruderOf, !!settings.printFlipped));

  const printed = columns.filter((c) => c.bands.length > 0).map((c) => c.bands);
  const toolChanges = minToolChanges(printed, step, firstLayer(nozzle));
  const mm = columns.reduce((s, c) => s + c.cells * (c.bands[c.bands.length - 1]?.zHigh ?? 0), 0);
  const seamM = (input.seams ?? []).reduce((s, l) => s + (l.mm * unlike(all[l.a].bands, all[l.b].bands)) / step / 1000, 0);
  return {
    extruders,
    extruderOf,
    capFilamentId,
    issues,
    nozzle,
    layerHeight: step,
    firstLayerHeight: firstLayer(nozzle),
    sparseInfillPercent: 100,
    toolChanges,
    purgeGrams: toolChanges * PURGE_GRAMS_PER_CHANGE,
    purgeMinutes: toolChanges * paceOf(nozzle, material).purge,
    ...(input.cellMm2 && {
      minutes: printMinutes((mm * input.cellMm2) / 1000, step, toolChanges, seamM, nozzle, material),
    }),
    maxHeight: printed.reduce((m, bands) => Math.max(m, bands[bands.length - 1].zHigh), 0),
  };
}

// a model is planned for PLA, the material only changes what a swap costs
export function inMaterial(plan: PrintPlan, material: Material): PrintPlan {
  const [was, now] = [paceOf(plan.nozzle), paceOf(plan.nozzle, material)];
  if (was === now) return plan;
  return {
    ...plan,
    purgeMinutes: plan.toolChanges * now.purge,
    minutes: plan.minutes && plan.minutes + plan.toolChanges * (now.meshSwap - was.meshSwap),
  };
}

function offGridIssues(
  columns: { cells: number; bands: PrintedBand[] }[],
  step: number,
  nozzle: number,
  extruderOf: Record<string, number>,
  flipped: boolean,
): OffGridIssue[] {
  const out: OffGridIssue[] = [];
  const firstMm = firstLayer(nozzle);
  if (step < layerSteps(nozzle)[0] - 1e-9) {
    out.push({ code: 'offLayerGrid', severity: 'warn', cause: 'layerStep' });
  }
  let base = 0;
  let band = 0;
  let baseId: string | undefined;
  // under half the first layer the slicer drops the band, above it thickens it
  const lost = { cells: 0, id: undefined as string | undefined };
  const thin = { cells: 0, id: undefined as string | undefined };
  for (const { cells, bands } of columns) {
    if (bands.length === 0) continue;
    const [first, ...rest] = bands;
    if (flipped && first.role === 'base') continue;
    let baseOff = false;
    let bandOff = false;
    for (const b of rest) {
      if (isMultipleOf(b.zHigh - b.zLow, step)) continue;
      if (b.role === 'base') baseOff = true;
      else bandOff = true;
    }
    if (first.zHigh < firstMm - 1e-6) {
      const hit = first.zHigh <= firstMm / 2 + 1e-6 ? lost : thin;
      hit.cells += cells;
      hit.id ??= first.filamentId;
    } else if (!isOnLayerGrid(first.zHigh, step, firstMm)) {
      if (first.role === 'base') baseOff = true;
      else bandOff = true;
    }
    if (baseOff) {
      base += cells;
      baseId ??= bands.find((b) => b.role === 'base')!.filamentId;
    }
    if (bandOff) band += cells;
  }
  if (base > 0 && baseId) {
    out.push({ code: 'offLayerGrid', severity: 'warn', cause: 'base', filamentId: baseId, extruder: extruderOf[baseId], count: base });
  }
  if (band > 0) out.push({ code: 'offLayerGrid', severity: 'warn', cause: 'band', count: band });
  for (const [hit, severity] of [[lost, 'error'], [thin, 'warn']] as const) {
    if (hit.cells > 0 && hit.id) {
      out.push({ code: 'offLayerGrid', severity, cause: 'firstBand', filamentId: hit.id, extruder: extruderOf[hit.id], count: hit.cells });
    }
  }
  return out;
}

function minToolChanges(columns: PrintedBand[][], step: number, firstMm: number): number {
  const top = columns.reduce((m, c) => Math.max(m, c[c.length - 1].zHigh), 0);
  const at = new Array<number>(columns.length).fill(0);
  let cost: Map<string, number> | null = null;
  for (let k = 0; ; k++) {
    const bottom = k === 0 ? 0 : firstMm + (k - 1) * step;
    if (bottom >= top - 1e-6) break;
    const mid = k === 0 ? firstMm / 2 : bottom + step / 2;
    const present = new Set<string>();
    columns.forEach((c, j) => {
      while (at[j] < c.length && c[at[j]].zHigh <= mid) at[j]++;
      if (at[j] < c.length) present.add(c[at[j]].filamentId);
    });
    const n = present.size;
    if (n === 0) continue;
    const prev = cost;
    cost = new Map<string, number>();
    for (const last of present) {
      if (!prev) {
        cost.set(last, n - 1);
        continue;
      }
      let best = Infinity;
      for (const [f, c] of prev) {
        const swaps = present.has(f) && (f !== last || n === 1) ? n - 1 : n;
        best = Math.min(best, c + swaps);
      }
      cost.set(last, best);
    }
  }
  return cost ? Math.min(...cost.values()) : 0;
}

export function fallbackPlan(
  stacks: PlanInput['stacks'],
  o: Pick<PlanInput, 'amsSlots' | 'baseFilamentId' | 'filaments'> &
    Pick<PrintSettings, 'printFlipped' | 'addWhiteTop' | 'whiteTopThickness'>,
): PrintPlan {
  return planPrint({
    stacks,
    amsSlots: o.amsSlots,
    baseFilamentId: o.baseFilamentId,
    filaments: o.filaments,
    settings: {
      base: { r: 1, g: 1, b: 1 },
      layerStep: flatStep(),
      printFlipped: o.printFlipped,
      addWhiteTop: o.addWhiteTop,
      whiteTopThickness: o.whiteTopThickness,
    },
  });
}

export function extruderFor(plan: PrintPlan, filamentId: string): number {
  const e = plan.extruderOf[filamentId];
  if (!e) throw new Error(`Print plan has no extruder for filament "${filamentId}"`);
  return e;
}
