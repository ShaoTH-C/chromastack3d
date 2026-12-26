import type { MeshTexture } from './contract';
import { MeshLoadError } from './loadModel';

// enough for 0.4 mm cells on anything that fits the plate
const MAX_TEXTURE = 1024;

export async function bitmapToTexture(source: Blob): Promise<MeshTexture> {
  const bitmap = await createImageBitmap(source);
  const s = Math.min(1, MAX_TEXTURE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * s));
  const height = Math.max(1, Math.round(bitmap.height * s));
  let canvas: OffscreenCanvas | HTMLCanvasElement;
  if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(width, height);
  else {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) throw new MeshLoadError('broken');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { rgba: ctx.getImageData(0, 0, width, height).data, width, height };
}
