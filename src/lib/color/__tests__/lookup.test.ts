import { describe, expect, it } from 'vitest';
import { NAMED_COLORS, loadRal, nearestNamedColor, searchNamedColors, type NamedEntry } from '../lookup';
import { RAL_COLORS } from '../ral';
import { hexToRgb } from '../conversion';

const ALL = [...NAMED_COLORS, ...RAL_COLORS];
const names = (list: NamedEntry[]) => list.map((c) => c.name);
const find = (name: string) => ALL.find((c) => c.name === name)!;

describe('the named color tables', () => {
  it.each(['pantone', 'ral'] as const)('no two %s names carry the same hex', (system) => {
    const of = ALL.filter((c) => c.system === system);
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const c of of) {
      const other = seen.get(c.hex);
      if (other) twice.push(`${other} = ${c.name}`);
      seen.set(c.hex, c.name);
    }
    expect(twice).toEqual([]);
    expect(of.length).toBeGreaterThan(90);
  });

  it('every hex is six lowercase digits and every name is there once', () => {
    for (const c of ALL) expect(c.hex, c.name).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(names(ALL)).size).toBe(ALL.length);
  });

  it('has all of RAL Classic, each with both names', () => {
    expect(RAL_COLORS).toHaveLength(217);
    for (const c of RAL_COLORS) {
      expect(c.name).toMatch(/^RAL \d{4}$/);
      expect(c.desc, c.name).toBeTruthy();
      expect(c.zh, c.name).toMatch(/[一-鿿]/);
    }
  });

  it.each([
    ['RAL 1003', '#f9a800'],
    ['RAL 1018', '#faca30'],
    ['Pantone 100 C', '#f6eb61'],
    ['Pantone 219 C', '#da1884'],
    ['Pantone 226 C', '#d0006f'],
    ['Pantone 266 C', '#753bbd'],
    ['Pantone 288 C', '#002d72'],
    ['Pantone 444 C', '#717c7d'],
    ['Pantone 660 C', '#407ec9'],
    ['Pantone 661 C', '#003594'],
    ['Pantone 7406 C', '#f1c400'],
    ['Pantone 7686 C', '#1d4f91'],
    ['Pantone 7687 C', '#1d428a'],
  ])('%s is %s', (name, hex) => {
    expect(find(name).hex).toBe(hex);
  });

  it('keeps RAL out of the first screen and hands it over on request', async () => {
    expect(NAMED_COLORS.some((c) => c.system === 'ral')).toBe(false);
    expect(await loadRal()).toBe(RAL_COLORS);
  });
});

describe('searchNamedColors', () => {
  const top = (q: string) => searchNamedColors(q, 12, ALL)[0]?.name;

  it('finds CSS names and Pantone numbers as before', () => {
    expect(top('papayawhip')).toBe('papayawhip');
    expect(top('286C')).toBe('Pantone 286 C');
    expect(top('Pantone 485 C')).toBe('Pantone 485 C');
    expect(top('cool gray 7')).toBe('Pantone Cool Gray 7 C');
    expect(searchNamedColors('  ', 12, ALL)).toEqual([]);
  });

  it('finds a RAL color by number, however it is typed', () => {
    for (const q of ['RAL 9003', 'ral9003', '9003', ' Ral  9003 ']) expect(top(q)).toBe('RAL 9003');
    expect(top('RAL 6005')).toBe('RAL 6005');
    expect(names(searchNamedColors('ral 30', 12, ALL)).every((n) => n.startsWith('RAL 30'))).toBe(true);
  });

  it('finds a RAL color by what it is called, in English and in Chinese', () => {
    expect(top('traffic red')).toBe('RAL 3020');
    expect(top('Traffic Red')).toBe('RAL 3020');
    expect(top('信号红')).toBe('RAL 3001');
    expect(names(searchNamedColors('交通', 30, ALL))).toContain('RAL 3020');
    expect(names(searchNamedColors('anthracite', 12, ALL))).toEqual(['RAL 7016']);
  });

  it('puts a name before a description that only mentions the word', () => {
    const hits = names(searchNamedColors('red', 40, ALL));
    expect(hits[0]).toBe('red');
    expect(hits.indexOf('darkred')).toBeLessThan(hits.indexOf('RAL 3020'));
  });

  it('without RAL loaded it searches what is there', () => {
    expect(searchNamedColors('RAL 3020')).toEqual([]);
    expect(searchNamedColors('286')[0].name).toBe('Pantone 286 C');
  });
});

describe('nearestNamedColor', () => {
  it('returns the color itself for a listed hex', () => {
    expect(nearestNamedColor(hexToRgb('#faca30'), ALL)?.name).toBe('RAL 1018');
    expect(nearestNamedColor(hexToRgb('#407ec9'), ALL)?.name).toBe('Pantone 660 C');
    expect(nearestNamedColor({ r: 255, g: 239, b: 213 })?.name).toBe('papayawhip');
  });

  it('has nothing to say about an empty list', () => {
    expect(nearestNamedColor(hexToRgb('#123456'), [])).toBeNull();
  });
});
