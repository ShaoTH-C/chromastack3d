import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitSourceSize, peakAlpha } from '../decode';

// useImagePipeline.test.ts mocks it, and test files share their modules
const { decodeImage } = await vi.importActual<typeof import('../decode')>('../decode');

describe('fitSourceSize', () => {
  it('caps the long side at 1024 and keeps the aspect', () => {
    expect(fitSourceSize(4000, 3000)).toEqual({ width: 1024, height: 768 });
    expect(fitSourceSize(3000, 4000)).toEqual({ width: 768, height: 1024 });
    expect(fitSourceSize(5000, 3)).toEqual({ width: 1024, height: 1 });
  });

  it('never upscales', () => {
    expect(fitSourceSize(300, 200)).toEqual({ width: 300, height: 200 });
    expect(fitSourceSize(1024, 1024)).toEqual({ width: 1024, height: 1024 });
  });
});

describe('peakAlpha', () => {
  it('looks at alpha only', () => {
    expect(peakAlpha(new Uint8ClampedArray([255, 255, 255, 0, 200, 9, 9, 100, 0, 0, 0, 40]))).toBe(100);
    expect(peakAlpha(new Uint8ClampedArray([255, 255, 255, 0]))).toBe(0);
    expect(peakAlpha(new Uint8ClampedArray([0, 0, 0, 7, 0, 0, 0, 255]))).toBe(255);
  });
});

describe('decodeImage', () => {
  afterEach(() => vi.unstubAllGlobals());

  function browser(width: number, height: number) {
    const bitmap = (w: number, h: number) => ({ width: w, height: h, close: () => {} });
    const decode = vi.fn(async (_src: unknown, to?: { resizeWidth: number; resizeHeight: number }) =>
      to ? bitmap(to.resizeWidth, to.resizeHeight) : bitmap(width, height),
    );
    class Canvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        const cells = this.width * this.height;
        return { drawImage: () => {}, getImageData: () => ({ data: new Uint8ClampedArray(cells * 4).fill(255) }) };
      }
    }
    class Picture {
      src = '';
      decode = async () => {};
    }
    vi.stubGlobal('createImageBitmap', decode);
    vi.stubGlobal('OffscreenCanvas', Canvas);
    vi.stubGlobal('Image', Picture);
    return decode;
  }

  it('remembers the size of a file it had to scale down', async () => {
    browser(4000, 3000);
    const img = await decodeImage(new Blob(['x'], { type: 'image/jpeg' }), 'photo.jpg');
    expect(img).toMatchObject({ width: 1024, height: 768, fileWidth: 4000, fileHeight: 3000, name: 'photo.jpg' });
    expect(img.rgba).toHaveLength(1024 * 768 * 4);
  });

  it('leaves the file size out when nothing was scaled', async () => {
    browser(300, 200);
    const img = await decodeImage(new Blob(['x'], { type: 'image/png' }));
    expect([img.width, img.height, img.fileWidth, img.fileHeight]).toEqual([300, 200, undefined, undefined]);
  });

  it('opens an svg that comes without a type by its file name', async () => {
    const bitmaps = browser(300, 200);
    const img = await decodeImage(new Blob(['<svg viewBox="0 0 2 1"/>']), 'Logo.SVG');
    expect(bitmaps).not.toHaveBeenCalled();
    expect([img.width, img.height]).toEqual([1024, 512]);
    await decodeImage(new Blob(['<svg viewBox="0 0 2 1"/>']), 'logo.png');
    expect(bitmaps).toHaveBeenCalledTimes(1);
  });
});
