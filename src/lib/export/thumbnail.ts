import type { HeightMap, BatchBinRecipe } from '../image/contract';
import { binPaths, fillBins, outlinesFor } from '../image/paintOutlines';

export function binColors(binRecipes: Map<string, BatchBinRecipe>): Uint8ClampedArray {
  let bins = 0;
  for (const id of binRecipes.keys()) bins = Math.max(bins, Number(id.slice(4)) + 1);
  const out = new Uint8ClampedArray(bins * 4);
  for (const [id, recipe] of binRecipes) {
    if (!recipe.layers.some((l) => l.thickness > 0)) continue;
    const c = recipe.predicted;
    out.set([Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255), 255], Number(id.slice(4)) * 4);
  }
  return out;
}

export function thumbnailPixels(
  hm: HeightMap,
  binRecipes: Map<string, BatchBinRecipe>,
): Uint8ClampedArray {
  const { width: W, height: H, pixelToBin, alphaMask } = hm;
  const colors = binColors(binRecipes);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    if (alphaMask && !alphaMask[i]) continue;
    const b = pixelToBin[i] * 4;
    if (!colors[b + 3]) continue;
    out.set(colors.subarray(b, b + 4), i * 4);
  }
  return out;
}

export async function renderThumbnail(
  hm: HeightMap,
  binRecipes: Map<string, BatchBinRecipe>,
  size = 512,
): Promise<Uint8Array> {
  const scale = size / Math.max(hm.width, hm.height);
  const w = Math.round(hm.width * scale);
  const h = Math.round(hm.height * scale);
  // Safari got OffscreenCanvas late
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2D canvas');
  const outlines = outlinesFor(hm);
  const colors = binColors(binRecipes);
  ctx.translate(Math.floor((size - w) / 2), Math.floor((size - h) / 2));
  fillBins(ctx, binPaths(outlines, colors.length / 4), colors, outlines, w, h);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('no PNG');
  return new Uint8Array(await blob.arrayBuffer());
}
