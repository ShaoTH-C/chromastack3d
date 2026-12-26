import type { BatchBinRecipe, HeightMap, QuantizedImage } from '../image/contract';

export function buildHeightMap(
  quantized: QuantizedImage,
  recipes: Map<string, BatchBinRecipe>,
  physicalWidth: number,
  physicalHeight: number,
): HeightMap {
  return {
    width: quantized.width,
    height: quantized.height,
    physicalWidth,
    physicalHeight,
    pixelToBin: quantized.pixelToBin,
    binRecipes: recipes,
    alphaMask: quantized.alphaMask,
    edgeShift: quantized.edgeShift,
  };
}

export function binHeight(
  binId: string,
  recipes: Map<string, BatchBinRecipe>,
): number {
  const r = recipes.get(binId);
  if (!r) return 0;
  let h = 0;
  for (const layer of r.layers) if (layer.thickness > 0) h += layer.thickness;
  return h;
}

export function hasShape(hm: HeightMap): boolean {
  if (hm.alphaMask?.includes(0)) return true;
  const tops = [...hm.binRecipes.keys()].map((id) => binHeight(id, hm.binRecipes));
  return Math.max(...tops) - Math.min(...tops) > 1e-6;
}
