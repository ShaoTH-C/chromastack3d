import type { SourceImage } from './contract';
import { sizeSvgRoot } from './svgRoot';

export const MAX_SOURCE_SIDE = 1024;

export function fitSourceSize(
  width: number,
  height: number,
  max = MAX_SOURCE_SIDE,
): { width: number; height: number } {
  const s = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)) };
}

export async function decodeImage(blob: Blob, name?: string): Promise<SourceImage> {
  const svg = blob.type === 'image/svg+xml' || (!blob.type && /\.svg$/i.test(name ?? ''));
  if (svg) return decodeSvg(await blob.text(), name);
  const full = await createImageBitmap(blob);
  let bmp = full;
  try {
    const fit = fitSourceSize(full.width, full.height);
    if (fit.width !== full.width || fit.height !== full.height) {
      bmp = await createImageBitmap(full, {
        resizeWidth: fit.width,
        resizeHeight: fit.height,
        resizeQuality: 'high',
      });
    }
    const { width, height } = bmp;
    const img: SourceImage = { rgba: readPixels(bmp, width, height), width, height, name };
    return bmp === full ? img : { ...img, fileWidth: full.width, fileHeight: full.height };
  } finally {
    full.close();
    if (bmp !== full) bmp.close();
  }
}

async function decodeSvg(text: string, name?: string): Promise<SourceImage> {
  const sized = sizeSvgRoot(text, MAX_SOURCE_SIDE);
  if (!sized) throw new Error('No <svg> root');
  const { svg, width, height } = sized;
  const img = new Image();
  // Chrome taints the canvas for blob: URLs once there's a foreignObject
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const rgba = readPixels(img, width, height);
  if (peakAlpha(rgba) === 0) throw new Error('SVG drew nothing');
  return { rgba, width, height, name };
}

export function peakAlpha(rgba: Uint8ClampedArray): number {
  let peak = 0;
  for (let i = 3; i < rgba.length && peak < 255; i += 4) peak = Math.max(peak, rgba[i]);
  return peak;
}

function readPixels(src: CanvasImageSource, width: number, height: number): Uint8ClampedArray {
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) throw new Error('No 2d canvas context');
  ctx.drawImage(src, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}
