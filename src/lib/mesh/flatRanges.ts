export const MAX_FLAT_RANGES = 16;

export function flatRanges(flatZ: readonly number[], reach: number, limit = MAX_FLAT_RANGES): number[] {
  const z = [...flatZ].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of z) {
    const last = out.length - 1;
    if (last > 0 && v - out[last] <= reach) out[last] = v;
    else out.push(v, v);
  }
  return out.slice(-2 * limit);
}
