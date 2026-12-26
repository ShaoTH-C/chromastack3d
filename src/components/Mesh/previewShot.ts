import { opaqueBox } from '../../lib/export/opaqueBox';

type Shoot = (copy: (from: HTMLCanvasElement) => void) => void;

const FILL = 0.9;
let shoot: Shoot | null = null;

export function setPreviewSource(fn: Shoot | null): void {
  shoot = fn;
}

export async function previewThumbnail(size = 512): Promise<Uint8Array | undefined> {
  const shot = document.createElement('canvas');
  const ctx = shot.getContext('2d', { willReadFrequently: true });
  if (!shoot || !ctx) return undefined;
  shoot((from) => {
    shot.width = from.width;
    shot.height = from.height;
    ctx.drawImage(from, 0, 0);
  });
  const box = opaqueBox(ctx.getImageData(0, 0, shot.width, shot.height).data, shot.width, shot.height);
  if (!box) return undefined;
  const [x, y, w, h] = box;
  const s = (FILL * size) / Math.max(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.getContext('2d')?.drawImage(shot, x, y, w, h, (size - w * s) / 2, (size - h * s) / 2, w * s, h * s);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
}
