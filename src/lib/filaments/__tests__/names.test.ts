import { describe, expect, it } from 'vitest';
import { BAMBU_COLORS, officialNames, typicalTd } from '../bambuColors';
import { bambuSpool, DEFAULT_FILAMENTS, localizeSpools } from '../defaults';

const basic = BAMBU_COLORS['PLA Basic'];
const cyan = basic.find(([code]) => code === 10603)!;
const orange = basic.find(([code]) => code === 10300)!;

describe('spool names', () => {
  it('follow the language, a name the user gave stays', () => {
    const zh = localizeSpools([...DEFAULT_FILAMENTS, bambuSpool('PLA Basic', orange, 'en')], 'zh');
    expect(zh.map((f) => f.name)).toContain('PLA Basic 玉石白');
    expect(zh.at(-1)?.name).toBe('PLA Basic 橙色');
    expect(localizeSpools(zh, 'en').slice(0, -1).map((f) => f.name)).toEqual(DEFAULT_FILAMENTS.map((f) => f.name));
    const mine = { ...DEFAULT_FILAMENTS[0], name: '开封那卷' };
    expect(localizeSpools([mine], 'en')).toEqual([mine]);
  });

  it('of the built-in spools are on the official list with the same colour', () => {
    for (const f of DEFAULT_FILAMENTS) {
      expect(basic.find(([, , en]) => `PLA Basic ${en}` === f.name)?.[1]).toBe(f.hex);
    }
  });

  it('are unique, codes too', () => {
    const rows = Object.values(BAMBU_COLORS).flat();
    expect(new Set(rows.map(([code]) => code)).size).toBe(rows.length);
    expect(officialNames.size).toBe(rows.length * 2);
  });
});

describe('a spool from the official list', () => {
  it('keeps its measured values when it is a built-in one', () => {
    const f = bambuSpool('PLA Basic', cyan, 'zh');
    expect(f).toMatchObject({ id: 'bambu-cyan', name: 'PLA Basic 青色' });
    expect(f.km).toBeDefined();
  });

  it('gets a starting TD from its colour otherwise', () => {
    expect(bambuSpool('PLA Basic', orange, 'zh')).toMatchObject({ id: 'bambu-10300', hex: '#ff6a13', td: 4 });
    expect(bambuSpool('PLA Matte', orange, 'zh').km).toBeUndefined();
    expect(typicalTd('#ffffff')).toBe(4);
    expect(typicalTd('#000000')).toBe(0.5);
    expect(typicalTd('#8e9089')).toBeLessThan(2.5);
  });
});
