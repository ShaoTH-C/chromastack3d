import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_SOURCE_SIDE } from '../../../lib/image/decode';
import { SAMPLES } from '../samples';

const dir = new URL('../../../assets/samples/', import.meta.url);

describe('samples', () => {
  it('are small enough to be used as they are', () => {
    const files = readdirSync(dir);
    expect(files).toHaveLength(2 * SAMPLES.length);
    for (const f of files) {
      const b = readFileSync(new URL(f, dir));
      // lossy webp keeps its size at byte 26
      const side = Math.max(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
      expect(side).toBeLessThanOrEqual(f.includes('thumb') ? 300 : MAX_SOURCE_SIDE);
      expect(b.length).toBeLessThan(150_000);
    }
  });
});
