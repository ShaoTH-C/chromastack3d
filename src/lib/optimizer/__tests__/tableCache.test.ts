import { describe, expect, it } from 'vitest';
import { tableCache, tableKey } from '../tableCache';
import type { StackInput } from '../stackTable';
import type { PrintSettings } from '../../color/mixing';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';

const spool = (name: string) => DEFAULT_FILAMENTS.find((f) => f.id === `bambu-${name}`)!;
const KM: PrintSettings = {
  base: { r: 0.93, g: 0.93, b: 0.93 },
  layerStep: 0.08,
  colorLayers: 3,
  model: 'kubelkaMunk',
};

function input(over: Partial<StackInput> = {}, settings: Partial<PrintSettings> = {}): StackInput {
  return {
    colors: ['white', 'cyan', 'magenta', 'yellow'].map(spool),
    base: spool('white'),
    baseMm: 0.84,
    settings: { ...KM, ...settings },
    ...over,
  };
}

describe('tableKey', () => {
  const key = tableKey(input());

  it('is the same for the same print', () => {
    expect(tableKey(input())).toBe(key);
    expect(tableKey(input({}, { reliefMm: 2, addWhiteTop: true }))).toBe(key);
    const renamed = input().colors.map((f) => ({ ...f, name: 'x' }));
    expect(tableKey(input({ colors: renamed }))).toBe(key);
  });

  const changes: [string, StackInput][] = [
    ['spools', input({ colors: ['white', 'cyan', 'magenta', 'black'].map(spool) })],
    ['measured K', input({ colors: [{ ...spool('cyan'), km: { k: [1, 1, 1], s: [1, 1, 1] } }] })],
    ['TD', input({ colors: [{ ...spool('cyan'), td: 3 }] })],
    ['base', input({ base: spool('yellow') })],
    ['base thickness', input({ baseMm: 0.92 })],
    ['leveling', input({ level: true })],
    ['layer step', input({}, { layerStep: 0.12 })],
    ['color layers', input({}, { colorLayers: 4 })],
    ['model', input({}, { model: 'beerLambert' })],
    ['viewing mode', input({}, { viewingMode: 'transmissive' })],
    ['lamp', input({}, { illuminant: { r: 1, g: 0.8, b: 0.6 } })],
    ['print side', input({}, { printFlipped: true })],
    ['backing', input({}, { base: { r: 0, g: 0, b: 0 } })],
    ['lit white', input({}, { litWhite: { filamentId: 'bambu-white', mm: 1.32 } })],
  ];
  it.each(changes)('changes with the %s', (_, changed) => {
    expect(tableKey(changed)).not.toBe(key);
  });
});

describe('tableCache', () => {
  it('builds a table once', () => {
    const cache = tableCache();
    const t = cache.get(input());
    expect(cache.get(input())).toBe(t);
    expect(cache.get(input({ baseMm: 0.92 }))).not.toBe(t);
    expect(cache.held()).toBe(2 * t.size);
  });

  it('drops the table used longest ago once it holds too many stacks', () => {
    const size = tableCache().get(input()).size;
    const cache = tableCache(2 * size);
    const a = cache.get(input({ baseMm: 0.84 }));
    const b = cache.get(input({ baseMm: 0.92 }));
    expect(cache.get(input({ baseMm: 0.84 }))).toBe(a);
    cache.get(input({ baseMm: 1 }));
    expect(cache.held()).toBe(2 * size);
    expect(cache.get(input({ baseMm: 0.84 }))).toBe(a);
    expect(cache.get(input({ baseMm: 0.92 }))).not.toBe(b);
  });

  it('keeps the table just asked for, however big', () => {
    const cache = tableCache(1);
    const t = cache.get(input());
    expect(cache.get(input())).toBe(t);
    cache.get(input({ baseMm: 0.92 }));
    expect(cache.held()).toBe(t.size);
  });
});
