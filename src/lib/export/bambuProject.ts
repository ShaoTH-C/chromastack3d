import type { RGB } from '../color/conversion';
import type { Filament } from '../color/mixing';
import { DEFAULT_MATERIAL, DEFAULT_NOZZLE, nearest, NOZZLES, type Material } from '../slicer';

export interface Printer {
  id: string;
  model: string;
  bed: [number, number];
  height: number;
  // Studio's Z limit can differ from the usable model height.
  printableHeight?: number;
  // front left, the P1/X1 toolhead can't print there
  corner?: [number, number];
  shared?: [number, number];
  process: string;
  // the rest by nozzle size
  quality: Record<string, Record<string, string>>;
  bambu: Record<Material, Record<string, string>>;
  generic: Record<string, string>;
  // mm³ to push out on a swap
  nozzles: number[];
}

export interface Footprint {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface ProjectSetup {
  printer: Printer;
  material?: Material;
  filaments: (Filament | null)[];
  footprint: Footprint;
}

export interface PlateLayout {
  move: [number, number];
  tower: [number, number] | null;
}

type Quality = Printer['quality'];

const HIGH = { '0.08': 'High Quality', '0.12': 'High Quality', '0.16': 'High Quality', '0.2': 'Standard' };
const STANDARD_06 = { '0.18': 'Standard', '0.24': 'Standard', '0.3': 'Standard' };
const STANDARD_08 = { '0.24': 'Standard', '0.32': 'Standard', '0.4': 'Standard' };
const FINE_02 = { '0.06': 'High Quality', '0.08': 'High Quality', '0.1': 'High Quality' };
const BALANCED = 'Balanced Quality';
const STRONG = 'Balanced Strength';

const X1: Quality = { '0.2': { ...FINE_02, '0.12': 'Standard' }, '0.4': HIGH, '0.6': STANDARD_06, '0.8': STANDARD_08 };
const A1: Quality = {
  '0.2': { ...FINE_02, '0.12': 'Draft' },
  '0.4': HIGH,
  '0.6': { '0.18': 'Fine', '0.24': 'Optimal', '0.3': 'Standard' },
  '0.8': { '0.24': 'Fine', '0.32': 'Optimal', '0.4': 'Standard' },
};
const H2: Quality = {
  '0.2': { '0.08': 'High Quality', '0.1': 'Standard', '0.12': BALANCED },
  '0.4': HIGH,
  '0.6': { '0.18': BALANCED, '0.24': BALANCED, '0.3': 'Standard' },
  '0.8': { '0.24': BALANCED, '0.32': BALANCED, '0.4': 'Standard' },
};
const H2C: Quality = {
  ...H2,
  '0.6': { '0.18': BALANCED, '0.24': STRONG, '0.3': 'Standard' },
  '0.8': { '0.24': BALANCED, '0.32': STRONG, '0.4': 'Standard' },
};
const H2D: Quality = {
  ...H2C,
  '0.2': { '0.08': 'Extra Fine', '0.1': 'Standard', '0.12': BALANCED },
  '0.4': { '0.08': 'Extra Fine', '0.12': 'Fine', '0.16': BALANCED, '0.2': 'Standard' },
};

const p1x1 = { bed: [256, 256], height: 250, corner: [18, 28], nozzles: [107] } as const;

type Naming = (nozzle: number) => string;

// the nozzles listed have a filament preset of their own
const own =
  (who: string, ...sizes: number[]): Naming =>
  (n) =>
    ` @BBL ${who}${sizes.includes(n) ? ` ${n} nozzle` : ''}`;
const x1Generic: Naming = (n) => (n === 0.2 ? ' @0.2 nozzle' : '');
// one preset for both big nozzles
const wide =
  (size: number, name: Naming): Naming =>
  (n) =>
    name(n < 0.6 ? n : size);

function printer(
  id: string,
  p: {
    bed: readonly [number, number];
    height: number;
    printableHeight?: number;
    corner?: readonly [number, number];
    shared?: readonly [number, number];
    nozzles: readonly number[];
  },
  names: { model?: string; process?: string; quality: Quality; pla: Naming; petg: Naming; generic: Naming },
): Printer {
  const bySize = (name: Naming) => Object.fromEntries(NOZZLES.map((n) => [n, name(n)]));
  return {
    id,
    model: names.model ?? `Bambu Lab ${id}`,
    bed: [...p.bed],
    height: p.height,
    printableHeight: p.printableHeight,
    corner: p.corner && [...p.corner],
    shared: p.shared && [...p.shared],
    process: names.process ?? id,
    quality: names.quality,
    bambu: { PLA: bySize(names.pla), PETG: bySize(names.petg) },
    generic: bySize(names.generic),
    nozzles: [...p.nozzles],
  };
}

// from the profiles in Studio 02.06
export const PRINTERS: Printer[] = [
  printer('P1S', p1x1, {
    process: 'X1C',
    quality: X1,
    pla: (n) => own(n === 0.4 || n === 0.6 ? 'P1S' : 'X1C', n)(n),
    petg: wide(0.8, (n) => own(n === 0.4 ? 'P1S' : 'X1C', n)(n)),
    generic: x1Generic,
  }),
  printer('P1P', p1x1, {
    quality: A1,
    pla: own('P1P', 0.2, 0.6),
    petg: wide(0.8, (n) => own(n === 0.4 ? 'P1P' : 'X1C', n)(n)),
    generic: own('P1P', 0.2),
  }),
  printer(
    'P2S',
    { bed: [256, 256], height: 256, nozzles: [110] },
    { quality: H2, pla: own('P2S', 0.2, 0.6, 0.8), petg: wide(0.6, own('P2S', 0.2, 0.4, 0.6)), generic: own('P2S', 0.2) },
  ),
  printer('X1C', p1x1, {
    model: 'Bambu Lab X1 Carbon',
    quality: X1,
    pla: own('X1C', 0.2, 0.6, 0.8),
    petg: own('X1C', 0.2, 0.6, 0.8),
    generic: x1Generic,
  }),
  printer('X1E', p1x1, {
    process: 'X1C',
    quality: X1,
    pla: own('X1C', 0.2, 0.8),
    petg: wide(0.8, own('X1C', 0.2, 0.8)),
    generic: x1Generic,
  }),
  printer(
    'X2D',
    { bed: [256, 256], height: 256, printableHeight: 261, shared: [20.5, 256], nozzles: [92, 92] },
    { quality: H2, pla: own('X2D', 0.2, 0.4), petg: own('X2D', 0.2, 0.4), generic: own('X2D', 0.2, 0.4) },
  ),
  printer(
    'A1',
    { bed: [256, 256], height: 256, nozzles: [92] },
    { quality: A1, pla: own('A1', 0.2), petg: wide(0.8, own('A1', 0.2, 0.8)), generic: own('A1', 0.2) },
  ),
  printer(
    'A1 mini',
    { bed: [180, 180], height: 180, nozzles: [92] },
    { process: 'A1M', quality: A1, pla: own('A1M', 0.2), petg: wide(0.8, own('A1M', 0.2, 0.8)), generic: own('A1M', 0.2) },
  ),
  printer(
    'H2S',
    { bed: [340, 320], height: 340, nozzles: [145] },
    { quality: H2, pla: own('H2S', 0.2, 0.6, 0.8), petg: own('H2S', 0.2, 0.6, 0.8), generic: own('H2S', 0.2) },
  ),
  printer(
    'H2D',
    { bed: [350, 320], height: 320, printableHeight: 325, shared: [25, 325], nozzles: [130, 145] },
    { quality: H2D, pla: own('H2D', 0.2, 0.6, 0.8), petg: own('H2D', 0.2, 0.4, 0.6, 0.8), generic: own('H2D', 0.2) },
  ),
  printer(
    'H2C',
    { bed: [330, 320], height: 320, printableHeight: 325, shared: [25, 325], nozzles: [130, 145] },
    { quality: H2C, pla: own('H2C', 0.2, 0.6, 0.8), petg: own('H2C', 0.2, 0.6, 0.8), generic: own('H2C', 0.2, 0.4) },
  ),
];

export const DEFAULT_PRINTER = 'P1S';
export const OTHER_PRINTER = 'other';

export function findPrinter(id: string | undefined): Printer | null {
  return PRINTERS.find((p) => p.id === id) ?? null;
}

const EDGE = 5;

const isBambu = (f: Pick<Filament, 'brand'>) => /bambu|拓竹/i.test(f.brand);

// [print height, least side] from WipeTower.cpp
const LEAST_TOWER = [[5, 5], [100, 20], [250, 40], [350, 60]];

function leastTower(height: number): number {
  const i = LEAST_TOWER.findIndex(([h]) => height <= h);
  if (i <= 0) return i === 0 ? 5 : 60;
  const [h0, s0] = LEAST_TOWER[i - 1];
  const [h1, s1] = LEAST_TOWER[i];
  return s0 + ((height - h0) / (h1 - h0)) * (s1 - s0);
}

export interface Tower {
  side: number;
  gap: number;
}

// Print::wipe_tower_data in Studio 02.06
export function primeTower(
  p: Pick<Printer, 'nozzles'>,
  slots: (Pick<Filament, 'brand'> | null)[],
  print: { filaments: number; layerHeight: number; height: number },
): Tower | null {
  const n = print.filaments;
  if (n < 2) return null;
  // one generic slot counts for all, even an unused one
  const [prime, swap] = slots.every((f) => f && isBambu(f)) ? [30, 12] : [45, 24];
  const volume = p.nozzles.length === 2 ? prime * n + swap * Math.floor(n / 2) : prime * (n - 1);
  const side = Math.max(leastTower(print.height), Math.sqrt((1.5 * volume) / print.layerHeight));
  return { side: side + 8 / Math.SQRT2, gap: Math.min(8, Math.max(3, 0.08 * print.height)) + 3 };
}

const area = (p: Pick<Printer, 'bed' | 'shared'>) => [p.shared ?? [0, p.bed[0]], [0, p.bed[1]]];

export function plateScale(
  p: Pick<Printer, 'bed' | 'corner' | 'shared'>,
  width: number,
  depth: number,
): number {
  const [w, d] = area(p).map(([lo, hi]) => hi - lo - 2 * EDGE);
  const room = Math.min(w / width, d / depth);
  if (!p.corner) return room;
  const beside = (p.bed[0] - EDGE - p.corner[0]) / width;
  const behind = (p.bed[1] - EDGE - p.corner[1]) / depth;
  return Math.min(room, Math.max(beside, behind));
}

export function fitsPlate(p: Printer, width: number, depth: number): boolean {
  return plateScale(p, width, depth) >= 1;
}

export function besideTower(p: Printer, t: Tower): [number, number] {
  const [w, d] = area(p).map(([lo, hi]) => hi - lo - 2 * EDGE - t.side - t.gap);
  return [w, d];
}

export function plateLayout(p: Printer, f: Footprint, t: Tower | null): PlateLayout {
  const range = area(p);
  const size = [f.x1 - f.x0, f.y1 - f.y0];
  const at = size.map((s, i) => (range[i][0] + range[i][1] - s) / 2);
  const most = t && besideTower(p, t);
  const axis = most ? [0, 1].find((i) => size[i] <= most[i]) : undefined;
  let tower: PlateLayout['tower'] = null;
  if (t && axis !== undefined) {
    at[axis] = Math.max(at[axis], range[axis][0] + EDGE + t.side + t.gap);
    const beside = at[axis] - t.side - t.gap;
    const other = 1 - axis;
    const across = (range[other][0] + range[other][1] - t.side) / 2;
    tower = axis === 0 ? [beside, across] : [across, beside];
  } else if (p.corner && at[0] < p.corner[0] && at[1] < p.corner[1]) {
    const i = size[0] <= p.bed[0] - EDGE - p.corner[0] ? 0 : 1;
    at[i] = p.bed[i] - EDGE - size[i];
  }
  return { move: [at[0] - f.x0, at[1] - f.y0], tower };
}

const luma = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;

export function purgeVolume(from: RGB, to: RGB, nozzle: number): number {
  const d = [to.r - from.r, to.g - from.g, to.b - from.b];
  const light = luma(d[0], d[1], d[2]);
  const tint = Math.hypot(d[0] - light, d[1] - light, d[2] - light);
  const v = nozzle + 25 + 490 * Math.max(0, light) ** 0.7 + 40 * Math.max(0, -light) + 205 * tint ** 0.7;
  return Math.min(900, Math.round(v));
}

// [name, id] of Bambu's own spools and of everyone else's
const PRESETS: Record<Material, { bambu: [string, string]; generic: [string, string] }> = {
  PLA: { bambu: ['Bambu PLA Basic', 'GFA00'], generic: ['Generic PLA', 'GFL99'] },
  PETG: { bambu: ['Bambu PETG HF', 'GFG02'], generic: ['Generic PETG', 'GFG99'] },
};

const EMPTY_SLOT: Pick<Filament, 'brand' | 'hex' | 'color'> = { brand: '', hex: '#ffffff', color: { r: 1, g: 1, b: 1 } };

export function projectConfig(
  setup: ProjectSetup,
  layerHeight: number,
  tower: PlateLayout['tower'],
  nozzle = DEFAULT_NOZZLE,
): string {
  const { printer: p, material = DEFAULT_MATERIAL } = setup;
  const slots = setup.filaments.map((f) => f ?? EMPTY_SLOT);
  const bambu = slots.map(isBambu);
  const { bambu: ours, generic } = PRESETS[material];
  const each = <T>(v: T) => slots.map(() => v);
  const size = String(nozzle);
  const step = Number(layerHeight.toFixed(2));
  const quality = p.quality[size];
  const preset = nearest(Object.keys(quality).map(Number), step);
  // the preset covers the rest
  const changed = [
    ...(preset === step ? [] : ['layer_height']),
    ...(tower ? [] : ['enable_prime_tower']),
  ].join(';');
  const config = {
    from: 'project',
    name: 'project_settings',
    version: '02.00.00.00',
    printer_technology: 'FFF',
    printer_model: p.model,
    printer_variant: size,
    printer_settings_id: `${p.model} ${size} nozzle`,
    nozzle_diameter: p.nozzles.map(() => size),
    curr_bed_type: 'Textured PEI Plate',
    print_settings_id: `${preset.toFixed(2)}mm ${quality[preset]} @BBL ${p.process}${nozzle === DEFAULT_NOZZLE ? '' : ` ${size} nozzle`}`,
    layer_height: String(step),
    printable_height: String(p.printableHeight ?? p.height),
    enable_prime_tower: tower ? '1' : '0',
    ...(tower ? { wipe_tower_x: [tower[0].toFixed(1)], wipe_tower_y: [tower[1].toFixed(1)] } : {}),
    filament_settings_id: bambu.map((b) => (b ? ours[0] + p.bambu[material][size] : generic[0] + p.generic[size])),
    filament_ids: bambu.map((b) => (b ? ours[1] : generic[1])),
    filament_vendor: bambu.map((b) => (b ? 'Bambu Lab' : 'Generic')),
    filament_type: each(material),
    filament_diameter: each('1.75'),
    filament_colour: slots.map((f) => f.hex.toUpperCase()),
    // Studio rejects a multi-filament project without these two
    filament_extruder_variant: each('Direct Drive Standard'),
    filament_self_index: slots.map((_, i) => String(i + 1)),
    filament_map: each('1'),
    flush_multiplier: p.nozzles.map(() => '1'),
    flush_volumes_vector: slots.flatMap(() => ['140', '140']),
    flush_volumes_matrix: p.nozzles.flatMap((volume) =>
      slots.flatMap((from) =>
        slots.map((to) => String(from === to ? 0 : purgeVolume(from.color, to.color, volume))),
      ),
    ),
    different_settings_to_system: [changed, ...each(''), ''],
    inherits_group: ['', ...each(''), ''],
  };
  return JSON.stringify(config, null, 4);
}
