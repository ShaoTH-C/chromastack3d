import { hexToRgb } from '../color/conversion';
import type { Filament } from '../color/mixing';
import { BAMBU_COLORS, typicalTd, type BambuColor, type BambuLine } from './bambuColors';
import { bambuSpool } from './defaults';

export interface SpoolList {
  spools: Filament[];
  skipped: number;
}

type Row = Record<string, unknown>;

const TD_MIN = 0.1;
export const TD_MAX = 50;

const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

function asHex(v: unknown): string | null {
  const digits = text(v)
    .toLowerCase()
    .match(/^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/)?.[1];
  return digits ? `#${digits}` : null;
}

function asTd(v: unknown): number | null {
  const n = typeof v === 'number' ? v : parseFloat(text(v));
  return Number.isFinite(n) && n > 0 ? Math.min(TD_MAX, Math.max(TD_MIN, n)) : null;
}

const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

const LINE_WORDS: [string, BambuLine][] = [
  ['matte', 'PLA Matte'],
  ['lite', 'PLA Lite'],
];

function officialColor(...parts: string[]): [BambuLine, BambuColor] | null {
  const words = parts.join(' ').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const line = LINE_WORDS.find(([w]) => words.includes(w))?.[1] ?? 'PLA Basic';
  const rest = words.filter((w) => !['pla', 'bambu', 'lab', 'basic', 'matte', 'lite'].includes(w)).join(' ');
  const color = BAMBU_COLORS[line].find((c) => c[2].toLowerCase() === rest);
  return color ? [line, color] : null;
}

function spoolOf(row: Row, lang: 'zh' | 'en'): Filament | null {
  const at: Row = {};
  for (const [k, v] of Object.entries(row)) at[k.trim().toLowerCase()] = v;
  const hex = asHex(at.color ?? at.hex ?? at.colour);
  if (!hex) return null;
  const brand = text(at.brand ?? at.manufacturer ?? at.vendor);
  const type = text(at.type ?? at.material);
  const bare = text(at.name) || hex.toUpperCase();
  const td = asTd(at.transmissivity ?? at.td);

  if (/bambu/i.test(brand)) {
    const official = officialColor(brand, type, bare);
    if (official) {
      const spool = bambuSpool(official[0], official[1], lang);
      return spool.km || td === null ? spool : { ...spool, td };
    }
  }
  const name = type && !bare.toLowerCase().includes(type.toLowerCase()) ? `${type} ${bare}` : bare;
  const uuid = text(at.uuid ?? at.id).replace(/[{}]/g, '');
  return {
    id: uuid ? `hf_${uuid}` : `hf_${slug(brand)}_${slug(name)}_${hex.slice(1)}`,
    brand,
    name,
    hex,
    td: td ?? typicalTd(hex),
    color: hexToRgb(hex),
  };
}

function fromRows(rows: unknown[], lang: 'zh' | 'en'): SpoolList {
  const byId = new Map<string, Filament>();
  for (const row of rows) {
    const spool = isRow(row) ? spoolOf(row, lang) : null;
    if (spool && !byId.has(spool.id)) byId.set(spool.id, spool);
  }
  return { spools: [...byId.values()], skipped: rows.length - byId.size };
}

function csvRows(source: string): Row[] {
  const lines = source.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const sep = ['\t', ';', ','].find((s) => lines[0].includes(s)) ?? ',';
  const cells = lines.map((l) => l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, '$1')));
  const headed = !cells[0].some(asHex);
  const keys = headed ? cells[0].map((c) => c.toLowerCase()) : ['name', 'hex', 'td', 'brand'];
  return cells.slice(headed ? 1 : 0).map((row) => Object.fromEntries(row.map((c, i) => [keys[i] ?? `col${i}`, c])));
}

export function parseSpoolList(source: string, lang: 'zh' | 'en'): SpoolList | null {
  let rows: unknown[] | undefined;
  try {
    const data: unknown = JSON.parse(source);
    rows = Array.isArray(data) ? data : isRow(data) ? Object.values(data).find(Array.isArray) : undefined;
  } catch {
    rows = csvRows(source);
  }
  if (!rows || rows.length === 0) return null;
  const list = fromRows(rows, lang);
  return list.spools.length > 0 ? list : null;
}

export function addSpools(library: Filament[], incoming: Filament[]): { filaments: Filament[]; added: Filament[] } {
  const key = (f: Filament) => `${f.brand}\n${f.name}`.toLowerCase();
  const ids = new Set(library.map((f) => f.id));
  const names = new Set(library.map(key));
  const added = incoming.filter((f) => !ids.has(f.id) && !names.has(key(f)));
  return { filaments: [...library, ...added], added };
}
