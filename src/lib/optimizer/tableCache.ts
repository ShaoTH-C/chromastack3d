import type { Filament } from '../color/mixing';
import { buildStackTable, type StackInput, type StackTable } from './stackTable';

// stacks, 20 bytes each
const BUDGET = 600_000;

const optics = (f: Filament) => [f.id, f.color, f.td, f.tdRgb, f.tdRgbTransmissive, f.km];

// everything buildStackTable reads, relief comes in as baseMm
export function tableKey(o: StackInput): string {
  const s = o.settings;
  return JSON.stringify([
    o.colors.map(optics),
    o.base && optics(o.base),
    o.baseMm,
    !!o.level,
    s.base,
    s.layerStep,
    s.nozzle,
    s.colorLayers,
    s.model,
    s.viewingMode,
    s.illuminant,
    !!s.printFlipped,
    s.litWhite,
  ]);
}

export interface TableCache {
  get(o: StackInput): StackTable;
  held(): number;
}

export function tableCache(budget = BUDGET): TableCache {
  const tables = new Map<string, StackTable>();
  let held = 0;
  return {
    get(o) {
      const key = tableKey(o);
      let t = tables.get(key);
      if (t) tables.delete(key);
      else {
        t = buildStackTable(o);
        held += t.size;
      }
      tables.set(key, t);
      for (const [k, old] of tables) {
        if (held <= budget || k === key) break;
        tables.delete(k);
        held -= old.size;
      }
      return t;
    },
    held: () => held,
  };
}

export const stackTables = tableCache();
