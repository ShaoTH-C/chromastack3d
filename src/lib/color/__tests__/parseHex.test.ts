import { describe, expect, it } from 'vitest';
import { parseHex } from '../conversion';

describe('parseHex', () => {
  it('takes six digits with or without the hash', () => {
    expect(parseHex('#3B82F6')).toBe('#3b82f6');
    expect(parseHex(' 3b82f6 ')).toBe('#3b82f6');
  });

  it('takes three digits only when asked, they are also a half-typed six', () => {
    expect(parseHex('#38f')).toBeNull();
    expect(parseHex('#38f', true)).toBe('#3388ff');
  });

  it('refuses the rest', () => {
    for (const s of ['', '#', '3b82f', '#3b82f6a', 'red', '#gggggg']) expect(parseHex(s, true)).toBeNull();
  });
});
