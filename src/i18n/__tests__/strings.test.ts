import { describe, expect, it } from 'vitest';
import { PACKS } from '../index';

const holes = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();

describe('strings', () => {
  it.each(Object.entries(PACKS))('%s has every key in both languages', (_, pack) => {
    expect(Object.keys(pack.en)).toEqual(Object.keys(pack.zh));
    for (const key of Object.keys(pack.zh)) {
      expect(holes(pack.en[key]), key).toEqual(holes(pack.zh[key]));
      expect(pack.en[key], key).not.toMatch(key === 'shell.lang.tip' ? /^$/ : /[一-鿿]/);
    }
  });

  it('no key lives in two files', () => {
    const keys = Object.values(PACKS).flatMap((p) => Object.keys(p.zh));
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });
});
