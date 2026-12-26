import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { pdfFromPages, type PdfPage } from '../pdfFile';

const page = (width: number, height: number, v: number): PdfPage => ({
  width,
  height,
  rgba: new Uint8ClampedArray(width * height * 4).map((_, i) => (i % 4 === 3 ? 255 : v)),
});
const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('pdfFromPages', () => {
  const bytes = pdfFromPages([page(3, 2, 10), page(4, 5, 200)], '配方 1');
  const raw = latin1(bytes);

  it('points every xref entry at its object', () => {
    const at = Number(raw.match(/startxref\n(\d+)/)?.[1]);
    expect(raw.slice(at, at + 4)).toBe('xref');
    const entries = [...raw.slice(at).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(entries).toHaveLength(3 + 2 * 3);
    entries.forEach((o, i) => expect(raw.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  it('keeps the pixels of each page', () => {
    const images = [...raw.matchAll(/\/Width (\d+) \/Height (\d+)[^>]*\/Length (\d+)>>\nstream\n/g)];
    expect(images.map((m) => [m[1], m[2]])).toEqual([['3', '2'], ['4', '5']]);
    const pixels = images.map((m) => {
      const start = m.index + m[0].length;
      return unzlibSync(bytes.slice(start, start + Number(m[3])));
    });
    expect(pixels[0]).toEqual(new Uint8Array(18).fill(10));
    expect(pixels[1]).toEqual(new Uint8Array(60).fill(200));
  });

  it('writes the title as UTF-16', () => {
    expect(raw).toContain('/Title <feff914d65b900200031>');
  });
});
