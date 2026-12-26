import { outsideSrgb } from '../color/p3';
import type { Photo } from './marks';

const PHOTO_MAX_SIDE = 1600;

type PhotoLoadError = 'heic' | 'decode';

function isHeic(file: Pick<File, 'name' | 'type'>): boolean {
  return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

function pixels(bmp: ImageBitmap, width: number, height: number, colorSpace: PredefinedColorSpace): ImageData {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace });
  if (!ctx) throw new Error('decode' satisfies PhotoLoadError);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

export async function loadPhoto(file: File): Promise<Photo> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // only Safari opens HEIC
    throw new Error((isHeic(file) ? 'heic' : 'decode') satisfies PhotoLoadError);
  }
  try {
    const s = Math.min(1, PHOTO_MAX_SIDE / Math.max(bmp.width, bmp.height));
    const width = Math.max(1, Math.round(bmp.width * s));
    const height = Math.max(1, Math.round(bmp.height * s));
    // phones shoot in P3, sRGB would cut cyan and yellow off
    const wide = pixels(bmp, width, height, 'display-p3');
    if (wide.colorSpace === 'display-p3' && outsideSrgb(wide.data)) return { width, height, data: wide.data, p3: true };
    return { width, height, data: pixels(bmp, width, height, 'srgb').data };
  } finally {
    bmp.close();
  }
}
