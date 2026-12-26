import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GridMessage, GridRequest } from '../image.worker';
import { buildPalette, prepareGrid } from '../../lib/image/prepare';
import { testPicture } from '../../test/picture';

const posted: { msg: GridMessage; transfer: Transferable[] }[] = [];
const fakeSelf = {
  postMessage: (msg: GridMessage, transfer: Transferable[]) => posted.push({ msg, transfer }),
  onmessage: null as ((e: MessageEvent<GridRequest>) => void) | null,
};

beforeAll(async () => {
  vi.stubGlobal('self', fakeSelf);
  await import('../image.worker');
});

afterAll(() => vi.unstubAllGlobals());

const send = (data: GridRequest) => {
  posted.length = 0;
  fakeSelf.onmessage?.({ data } as MessageEvent<GridRequest>);
  return posted[0];
};
const grid = { physicalWidth: 40, physicalHeight: 26.7, pitch: 0.8, minRegionMm2: 1 };

describe('image.worker', () => {
  it('says so when it never got a picture', () => {
    expect(send({ id: 1, paletteSize: 8, grid }).msg).toMatchObject({ type: 'error', id: 1 });
  });

  it('makes the grid, and keeps the picture for the next size', () => {
    const source = testPicture();
    const palette = buildPalette(source, 8);
    const first = send({ id: 2, source, paletteSize: 8, grid });
    expect(first.msg).toEqual({ type: 'grid', id: 2, grid: prepareGrid(source, palette, grid) });
    const larger = { ...grid, physicalWidth: 60, physicalHeight: 40 };
    expect(send({ id: 3, paletteSize: 8, grid: larger }).msg).toEqual({
      type: 'grid',
      id: 3,
      grid: prepareGrid(source, palette, larger),
    });
  });

  it('hands over its arrays, not the picture', () => {
    const source = testPicture();
    const { msg, transfer } = send({ id: 4, source, paletteSize: 8, grid });
    const q = msg.type === 'grid' ? msg.grid : null;
    expect(transfer).toContain(q!.pixelToBin.buffer);
    expect(transfer).toContain(q!.originalRgba.buffer);
    expect(transfer).not.toContain(source.rgba.buffer);
  });
});
