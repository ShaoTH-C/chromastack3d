import type {
  QuantizedImage,
  PaletteBin,
  QuantizeOptions,
} from './contract';
import {
  srgbToLinear,
  linearToSrgb,
  type RGB,
} from '../color/conversion';

// white is D65, rgbToLab uses D50
const REF_X = 0.95047;
const REF_Y = 1.0;
const REF_Z = 1.08883;

// linear sRGB to XYZ, IEC 61966-2-1
const M00 = 0.4124564, M01 = 0.3575761, M02 = 0.1804375;
const M10 = 0.2126729, M11 = 0.7151522, M12 = 0.0721750;
const M20 = 0.0193339, M21 = 0.1191920, M22 = 0.9503041;

const I00 =  3.2404542, I01 = -1.5371385, I02 = -0.4985314;
const I10 = -0.9692660, I11 =  1.8760108, I12 =  0.0415560;
const I20 =  0.0556434, I21 = -0.2040259, I22 =  1.0572252;

function fLab(t: number): number {
  return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27) * t / 116 + 16 / 116;
}
function fInvLab(t: number): number {
  const t3 = t * t * t;
  return t3 > 216 / 24389 ? t3 : (116 * t - 16) * (27 / 24389);
}

export function rgb255ToLab(r: number, g: number, b: number, out: Float32Array, offset: number): void {
  const rl = srgbToLinear(r / 255);
  const gl = srgbToLinear(g / 255);
  const bl = srgbToLinear(b / 255);
  const X = M00 * rl + M01 * gl + M02 * bl;
  const Y = M10 * rl + M11 * gl + M12 * bl;
  const Z = M20 * rl + M21 * gl + M22 * bl;
  const fx = fLab(X / REF_X);
  const fy = fLab(Y / REF_Y);
  const fz = fLab(Z / REF_Z);
  out[offset] = 116 * fy - 16;
  out[offset + 1] = 500 * (fx - fy);
  out[offset + 2] = 200 * (fy - fz);
}

function labToRgb01(L: number, a: number, b: number): RGB {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  const X = REF_X * fInvLab(fx);
  const Y = REF_Y * fInvLab(fy);
  const Z = REF_Z * fInvLab(fz);
  const rl = I00 * X + I01 * Y + I02 * Z;
  const gl = I10 * X + I11 * Y + I12 * Z;
  const bl = I20 * X + I21 * Y + I22 * Z;
  return {
    r: Math.min(1, Math.max(0, linearToSrgb(Math.min(1, Math.max(0, rl))))),
    g: Math.min(1, Math.max(0, linearToSrgb(Math.min(1, Math.max(0, gl))))),
    b: Math.min(1, Math.max(0, linearToSrgb(Math.min(1, Math.max(0, bl))))),
  };
}

function rgb01ToHex(rgb: RGB): string {
  const to = (x: number) =>
    Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0');
  return `#${to(rgb.r)}${to(rgb.g)}${to(rgb.b)}`;
}

function labDistSq(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
): number {
  const dx = ax - bx, dy = ay - by, dz = az - bz;
  return dx * dx + dy * dy + dz * dz;
}

const CLUSTER_MAX_DIM = 256;

function buildLabSamples(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { lab: Float32Array; count: number } {
  const scale = Math.max(1, Math.ceil(Math.max(width, height) / CLUSTER_MAX_DIM));
  const dw = Math.max(1, Math.floor(width / scale));
  const dh = Math.max(1, Math.floor(height / scale));
  const lab = new Float32Array(dw * dh * 3);
  let validCells = 0;

  for (let dy = 0; dy < dh; dy++) {
    for (let dx = 0; dx < dw; dx++) {
      const x0 = dx * scale;
      const y0 = dy * scale;
      const x1 = Math.min(width, x0 + scale);
      const y1 = Math.min(height, y0 + scale);
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = y0; y < y1; y++) {
        const rowBase = y * width * 4;
        for (let x = x0; x < x1; x++) {
          const i = rowBase + x * 4;
          if (rgba[i + 3] === 0) continue;
          r += rgba[i];
          g += rgba[i + 1];
          b += rgba[i + 2];
          n++;
        }
      }
      if (n === 0) {
        const off = (dy * dw + dx) * 3;
        lab[off] = NaN;
        lab[off + 1] = NaN;
        lab[off + 2] = NaN;
        continue;
      }
      const off = (dy * dw + dx) * 3;
      rgb255ToLab(r / n, g / n, b / n, lab, off);
      validCells++;
    }
  }
  return { lab, count: validCells };
}

function kmeansPlusPlusInit(
  samples: Float32Array,
  validIndices: Uint32Array,
  k: number,
  rng: () => number,
): Float32Array {
  const centroids = new Float32Array(k * 3);
  const n = validIndices.length;

  const first = validIndices[Math.floor(rng() * n)];
  centroids[0] = samples[first * 3];
  centroids[1] = samples[first * 3 + 1];
  centroids[2] = samples[first * 3 + 2];

  const distSq = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const idx = validIndices[i] * 3;
    distSq[i] = labDistSq(
      samples[idx], samples[idx + 1], samples[idx + 2],
      centroids[0], centroids[1], centroids[2],
    );
  }

  for (let c = 1; c < k; c++) {
    let total = 0;
    for (let i = 0; i < n; i++) total += distSq[i];
    if (total <= 0) {
      centroids[c * 3]     = centroids[0] + (rng() - 0.5) * 0.01;
      centroids[c * 3 + 1] = centroids[1] + (rng() - 0.5) * 0.01;
      centroids[c * 3 + 2] = centroids[2] + (rng() - 0.5) * 0.01;
      continue;
    }
    let target = rng() * total;
    let chosen = validIndices[n - 1];
    for (let i = 0; i < n; i++) {
      target -= distSq[i];
      if (target <= 0) {
        chosen = validIndices[i];
        break;
      }
    }
    centroids[c * 3]     = samples[chosen * 3];
    centroids[c * 3 + 1] = samples[chosen * 3 + 1];
    centroids[c * 3 + 2] = samples[chosen * 3 + 2];

    for (let i = 0; i < n; i++) {
      const idx = validIndices[i] * 3;
      const d = labDistSq(
        samples[idx], samples[idx + 1], samples[idx + 2],
        centroids[c * 3], centroids[c * 3 + 1], centroids[c * 3 + 2],
      );
      if (d < distSq[i]) distSq[i] = d;
    }
  }
  return centroids;
}

function lloyds(
  samples: Float32Array,
  validIndices: Uint32Array,
  centroids: Float32Array,
  k: number,
  maxIter: number,
  onProgress?: (frac: number) => void,
): { centroids: Float32Array; assignments: Uint16Array } {
  const n = validIndices.length;
  const assignments = new Uint16Array(n);
  const sumL = new Float64Array(k);
  const sumA = new Float64Array(k);
  const sumB = new Float64Array(k);
  const counts = new Uint32Array(k);

  for (let iter = 0; iter < maxIter; iter++) {
    sumL.fill(0); sumA.fill(0); sumB.fill(0); counts.fill(0);

    for (let i = 0; i < n; i++) {
      const idx = validIndices[i] * 3;
      const px = samples[idx], py = samples[idx + 1], pz = samples[idx + 2];
      let bestK = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const co = c * 3;
        const d = labDistSq(
          px, py, pz,
          centroids[co], centroids[co + 1], centroids[co + 2],
        );
        if (d < bestD) { bestD = d; bestK = c; }
      }
      assignments[i] = bestK;
      sumL[bestK] += px;
      sumA[bestK] += py;
      sumB[bestK] += pz;
      counts[bestK]++;
    }

    let maxShiftSq = 0;
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) continue;
      const newL = sumL[c] / counts[c];
      const newA = sumA[c] / counts[c];
      const newB = sumB[c] / counts[c];
      const co = c * 3;
      const shift = labDistSq(
        newL, newA, newB,
        centroids[co], centroids[co + 1], centroids[co + 2],
      );
      if (shift > maxShiftSq) maxShiftSq = shift;
      centroids[co] = newL;
      centroids[co + 1] = newA;
      centroids[co + 2] = newB;
    }

    if (onProgress) onProgress((iter + 1) / maxIter);

    if (maxShiftSq < 0.25) break;
  }
  return { centroids, assignments };
}

function assignFullResolution(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  centroids: Float32Array,
  k: number,
): { pixelToBin: Uint16Array; pixelCounts: Uint32Array } {
  const total = width * height;
  const pixelToBin = new Uint16Array(total);
  const pixelCounts = new Uint32Array(k);
  const labTmp = new Float32Array(3);

  for (let p = 0; p < total; p++) {
    const i = p * 4;
    if (rgba[i + 3] === 0) {
      pixelToBin[p] = 0;
      continue;
    }
    rgb255ToLab(rgba[i], rgba[i + 1], rgba[i + 2], labTmp, 0);
    let bestK = 0;
    let bestD = Infinity;
    for (let c = 0; c < k; c++) {
      const co = c * 3;
      const d = labDistSq(
        labTmp[0], labTmp[1], labTmp[2],
        centroids[co], centroids[co + 1], centroids[co + 2],
      );
      if (d < bestD) { bestD = d; bestK = c; }
    }
    pixelToBin[p] = bestK;
    pixelCounts[bestK]++;
  }
  return { pixelToBin, pixelCounts };
}

export function quantizeImage(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  opts: QuantizeOptions = {},
): QuantizedImage {
  const k = Math.max(2, Math.min(256, opts.paletteSize ?? 8));
  const maxIter = Math.max(1, opts.maxIterations ?? 25);
  const onProgress = opts.onProgress;

  if (rgba.length !== width * height * 4) {
    throw new Error(
      `quantizeImage: rgba.length=${rgba.length} doesn't match width*height*4=${
        width * height * 4
      }`,
    );
  }

  const seed =
    (rgba[0] | 0) * 73856093 ^
    (rgba[rgba.length - 1] | 0) * 19349663 ^
    width * 83492791 ^
    height;
  let state = (seed >>> 0) || 1;
  const rng = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };

  if (onProgress) onProgress(0);
  const { lab } = buildLabSamples(rgba, width, height);

  const sampleCount = lab.length / 3;
  const validList: number[] = [];
  for (let i = 0; i < sampleCount; i++) {
    if (!Number.isNaN(lab[i * 3])) validList.push(i);
  }
  const validIndices = new Uint32Array(validList);

  if (validIndices.length === 0) {
    const bins: PaletteBin[] = [
      {
        id: 'bin_0',
        color: { r: 0, g: 0, b: 0 },
        hex: '#000000',
        weight: 0,
        pixelCount: 0,
      },
    ];
    return {
      width, height, bins,
      pixelToBin: new Uint16Array(width * height),
      originalRgba: rgba,
    };
  }

  const effectiveK = Math.min(k, validIndices.length);

  const initCentroids = kmeansPlusPlusInit(lab, validIndices, effectiveK, rng);
  if (onProgress) onProgress(0.2);
  const { centroids } = lloyds(
    lab,
    validIndices,
    initCentroids,
    effectiveK,
    maxIter,
    onProgress ? (f) => onProgress(0.2 + f * 0.6) : undefined,
  );

  if (onProgress) onProgress(0.8);
  const { pixelToBin, pixelCounts } = assignFullResolution(
    rgba, width, height, centroids, effectiveK,
  );

  const totalAssigned = pixelCounts.reduce((s, n) => s + n, 0);
  const remap = new Int16Array(effectiveK).fill(-1);
  const bins: PaletteBin[] = [];
  for (let c = 0; c < effectiveK; c++) {
    if (pixelCounts[c] === 0) continue;
    const co = c * 3;
    const rgb = labToRgb01(centroids[co], centroids[co + 1], centroids[co + 2]);
    const hex = rgb01ToHex(rgb);
    remap[c] = bins.length;
    bins.push({
      id: `bin_${bins.length}`,
      color: rgb,
      hex,
      weight: totalAssigned > 0 ? pixelCounts[c] / totalAssigned : 0,
      pixelCount: pixelCounts[c],
    });
  }

  if (bins.length !== effectiveK) {
    for (let p = 0; p < pixelToBin.length; p++) {
      const r = remap[pixelToBin[p]];
      pixelToBin[p] = r >= 0 ? r : 0;
    }
  }

  const order = bins
    .map((_, i) => i)
    .sort((i, j) => bins[j].pixelCount - bins[i].pixelCount);
  const sortRemap = new Uint16Array(bins.length);
  const sortedBins: PaletteBin[] = [];
  for (let i = 0; i < order.length; i++) {
    const oldIdx = order[i];
    sortRemap[oldIdx] = i;
    const b = bins[oldIdx];
    sortedBins.push({ ...b, id: `bin_${i}` });
  }
  for (let p = 0; p < pixelToBin.length; p++) {
    pixelToBin[p] = sortRemap[pixelToBin[p]];
  }

  if (onProgress) onProgress(1);

  return {
    width,
    height,
    bins: sortedBins,
    pixelToBin,
    originalRgba: rgba,
  };
}
