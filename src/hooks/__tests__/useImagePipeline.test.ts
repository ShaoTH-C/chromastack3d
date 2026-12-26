import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadImage, openSavedImage, removeImage, stopGrid, syncGrid } from '../useImagePipeline';
import { useAppStore } from '../../store/useAppStore';
import { decodeImage } from '../../lib/image/decode';
import type { QuantizedImage, SourceImage } from '../../lib/image/contract';
import { NO_EDITS } from '../../lib/image/edits';
import type { GridMessage, GridRequest } from '../../workers/image.worker';

vi.mock('../../lib/image/decode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/image/decode')>()),
  decodeImage: vi.fn(),
}));

const pixel = (alpha: number): SourceImage => ({
  rgba: new Uint8ClampedArray([200, 30, 30, alpha]),
  width: 1,
  height: 1,
});

describe('loadImage', () => {
  const decode = vi.mocked(decodeImage);
  const current = pixel(255);
  const grid: QuantizedImage = {
    width: 1,
    height: 1,
    bins: [],
    pixelToBin: new Uint16Array(1),
    originalRgba: current.rgba,
  };

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    useAppStore.setState({ sourceImage: current, quantized: grid, imageStatus: 'idle', imageError: null });
  });

  it('replaces the current image', async () => {
    const next = pixel(128);
    decode.mockResolvedValue(next);
    await loadImage(new Blob());
    expect(useAppStore.getState().sourceImage).toBe(next);
    expect(useAppStore.getState().quantized).toBeNull();
  });

  it.each([
    ['a transparent image', () => Promise.resolve(pixel(0)), 'upload.error.empty'],
    ['a faint image', () => Promise.resolve(pixel(127)), 'upload.error.faint'],
    ['a broken file', () => Promise.reject(new Error('cannot decode')), 'upload.error.decode'],
    [
      'a dropped connection',
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/decode.js')),
      'upload.error.network',
    ],
  ])('keeps the current image after %s', async (_, result, error) => {
    decode.mockImplementation(result);
    await loadImage(new Blob());
    const s = useAppStore.getState();
    expect([s.imageStatus, s.imageError]).toEqual(['error', error]);
    expect(s.sourceImage).toBe(current);
    expect(s.quantized).toBe(grid);
  });

  it('a removed image stays away when another one was still being read', async () => {
    let arrive = (_: SourceImage) => {};
    decode.mockReturnValue(new Promise((done) => (arrive = done)));
    const loading = loadImage(new Blob());
    removeImage();
    arrive(pixel(255));
    await loading;
    const s = useAppStore.getState();
    expect([s.sourceImage, s.quantized, s.imageStatus]).toEqual([null, null, 'idle']);
  });
});

const posts: GridRequest[] = [];
let maker: FakeWorker;

class FakeWorker {
  onmessage: (e: { data: GridMessage }) => void = () => {};
  onerror: (e: { message?: string }) => void = () => {};
  constructor() {
    maker = this;
  }
  postMessage(msg: GridRequest) {
    posts.push(msg);
  }
  terminate() {}
}

describe('syncGrid', () => {
  const state = () => useAppStore.getState();
  const bin = { id: 'bin_0', color: { r: 1, g: 0, b: 0 }, hex: '#ff0000', weight: 1, pixelCount: 1 };
  const made = (bins = [bin]): QuantizedImage => ({
    width: 1,
    height: 1,
    bins,
    pixelToBin: new Uint16Array(1),
    originalRgba: new Uint8ClampedArray(4),
  });
  const answer = (at: number, grid = made()) => {
    maker.onmessage({ data: { type: 'grid', id: posts[at].id, grid } });
    return grid;
  };

  beforeEach(() => {
    posts.length = 0;
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    state().setSourceImage(pixel(255));
  });

  afterEach(() => {
    stopGrid();
    vi.unstubAllGlobals();
  });

  it('sends a picture once, then only what changed', () => {
    syncGrid();
    expect(posts[0].source).toBe(state().sourceImage);
    expect(state().imageStatus).toBe('preparing');
    const first = answer(0);
    expect(state().quantized).toBe(first);
    expect(state().imageStatus).toBe('idle');
    syncGrid();
    expect(posts).toHaveLength(1);
    useAppStore.setState({ paletteSize: 12 });
    syncGrid();
    expect(posts[1]).toMatchObject({ paletteSize: 12 });
    expect(posts[1].source).toBeUndefined();
  });

  it('follows a drag: one grid out, then the newest', () => {
    syncGrid();
    for (const paletteSize of [9, 10, 11]) {
      useAppStore.setState({ paletteSize });
      syncGrid();
    }
    expect(posts).toHaveLength(1);
    answer(0);
    expect(state().quantized).toBeNull();
    expect(state().imageStatus).toBe('preparing');
    expect(posts.map((p) => p.paletteSize).slice(1)).toEqual([11]);
    const last = answer(1);
    expect(state().quantized).toBe(last);
    expect(state().imageStatus).toBe('idle');
  });

  it('never puts the grid of one picture under another', () => {
    syncGrid();
    state().setSourceImage(pixel(255));
    syncGrid();
    answer(0);
    expect(state().quantized).toBeNull();
    expect(posts[1].source).toBe(state().sourceImage);
  });

  it('is done at once when the inputs go back to the grid on screen', () => {
    syncGrid();
    const shown = answer(0);
    const { paletteSize } = state();
    useAppStore.setState({ paletteSize: 5 });
    syncGrid();
    useAppStore.setState({ paletteSize });
    syncGrid();
    expect(state().imageStatus).toBe('idle');
    answer(1);
    expect(state().quantized).toBe(shown);
    expect(state().imageStatus).toBe('idle');
    expect(posts).toHaveLength(2);
  });

  it('a replaced colour needs no new grid and outlives the next one', () => {
    syncGrid();
    answer(0);
    state().swapColor('#ff0000', '#00ff00');
    syncGrid();
    expect(posts).toHaveLength(1);
    expect(state().quantized?.bins[0]).toMatchObject({ hex: '#00ff00', own: { hex: '#ff0000' } });
    useAppStore.setState({ paletteSize: 6 });
    syncGrid();
    answer(1);
    expect(state().quantized?.bins[0].hex).toBe('#00ff00');
    state().swapColor('#ff0000', null);
    expect(state().quantized?.bins[0]).toEqual(bin);
  });

  it('brings a removed picture back with its edits, colours and size', () => {
    const source = { ...pixel(255), width: 2 };
    const original = pixel(255);
    const edits = { ...NO_EDITS, turns: 1 as const };
    state().setSourceImage(source, { original, edits });
    state().resizePrint({ width: 50 });
    state().swapColor('#ff0000', '#00ff00');
    const undo = removeImage();
    syncGrid();
    expect(posts).toHaveLength(0);
    undo();
    expect([state().sourceImage, state().originalImage, state().pictureEdits]).toEqual([source, original, edits]);
    expect([state().physicalWidth, state().physicalHeight]).toEqual([50, 25]);
    syncGrid();
    answer(0);
    expect(state().quantized?.bins[0].hex).toBe('#00ff00');
  });

  it('leaves the status of a picture that is being read alone', () => {
    syncGrid();
    state().setImageStatus('decoding');
    answer(0);
    useAppStore.setState({ paletteSize: 6 });
    syncGrid();
    expect(state().imageStatus).toBe('decoding');
  });

  it('says when nothing of the picture is large enough to print', () => {
    syncGrid();
    answer(0, made([]));
    expect(state().quantized).toBeNull();
    expect([state().imageStatus, state().imageError]).toEqual(['error', 'upload.error.tooSmall']);
  });

  it.each([
    ['a crash', 'out of memory', 'upload.error.prepare'],
    ['a worker that did not load', undefined, 'upload.error.network'],
  ])('reports %s and starts over with a new worker', (_, message, error) => {
    syncGrid();
    maker.onerror({ message });
    expect([state().imageStatus, state().imageError]).toEqual(['error', error]);
    useAppStore.setState({ paletteSize: 7 });
    syncGrid();
    expect(posts[1].source).toBe(state().sourceImage);
    answer(1);
    expect(state().imageStatus).toBe('idle');
  });

  it('fits the size to the open picture when a recipe has lost its own', async () => {
    state().setSourceImage({ rgba: new Uint8ClampedArray(2 * 4).fill(255), width: 2, height: 1 });
    useAppStore.setState({
      savedRecipes: [
        {
          id: 'r',
          name: 'r',
          mode: 'image',
          amsSlots: [null, null, null, null],
          baseFilamentId: null,
          baseThickness: 0.84,
          createdAt: 1,
          targetHex: '#123456',
          layers: [],
          deltaE: 0,
          imageSnapshot: {
            bins: [],
            meanDeltaE: 0,
            maxDeltaE: 0,
            setup: {
              paletteSize: 8,
              physicalWidth: 60,
              physicalHeight: 60,
              aspectLocked: true,
              printPitch: 0.4,
              minRegionMm2: 1,
            },
          },
        },
      ],
    });
    expect(await openSavedImage('r')).toBe(false);
    expect([state().physicalWidth, state().physicalHeight]).toEqual([60, 30]);
  });
});
