import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPhoto } from '../loadPhoto';

const file = (name: string, type: string) => ({ name, type }) as File;

function browser(decodes: boolean, width = 400, height = 300, wide?: number[]) {
  vi.stubGlobal('createImageBitmap', async () => {
    if (!decodes) throw new Error('InvalidStateError');
    return { width, height, close: () => undefined };
  });
  vi.stubGlobal('document', {
    createElement: () => ({
      getContext: (_: string, { colorSpace }: { colorSpace: string }) => ({
        drawImage: () => undefined,
        getImageData: (_x: number, _y: number, w: number, h: number) => {
          const data = new Uint8ClampedArray(w * h * 4);
          if (wide && colorSpace === 'display-p3') for (let i = 0; i < data.length; i++) data[i] = wide[i % 4];
          return { data, colorSpace: wide ? colorSpace : undefined };
        },
      }),
    }),
  });
}

describe('loadPhoto', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('opens a HEIC photo where the browser can decode it', async () => {
    browser(true);
    const photo = await loadPhoto(file('IMG_0412.HEIC', 'image/heic'));
    expect([photo.width, photo.height, photo.data.length]).toEqual([400, 300, 400 * 300 * 4]);
  });

  it('caps the long side at 1600 px', async () => {
    browser(true, 3024, 4032);
    const photo = await loadPhoto(file('card.jpg', 'image/jpeg'));
    expect([photo.width, photo.height]).toEqual([1200, 1600]);
  });

  it('keeps colours that sRGB has no room for', async () => {
    browser(true, 40, 30, [0, 140, 255, 255]);
    const photo = await loadPhoto(file('card.jpg', 'image/jpeg'));
    expect([photo.p3, photo.data[1]]).toEqual([true, 140]);
  });

  it('stays in sRGB when that holds the whole photo', async () => {
    browser(true, 40, 30, [120, 130, 140, 255]);
    const photo = await loadPhoto(file('card.jpg', 'image/jpeg'));
    expect([photo.p3, photo.data[1]]).toEqual([undefined, 0]);
  });

  it('names HEIC only after decoding failed', async () => {
    browser(false);
    await expect(loadPhoto(file('IMG_0412.HEIC', ''))).rejects.toThrow('heic');
    await expect(loadPhoto(file('photo', 'image/heif'))).rejects.toThrow('heic');
    await expect(loadPhoto(file('card.tiff', 'image/tiff'))).rejects.toThrow('decode');
  });
});
