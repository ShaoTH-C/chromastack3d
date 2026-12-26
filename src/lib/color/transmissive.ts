import type { RGB } from './conversion';
import { linearToRgb, rgbToLinear } from './conversion';
import { filamentKM, layerRT, type LayerRT } from './km';
import type { Filament, Layer, LitWhite } from './mixing';

const EPS = 1e-6;

export function litWhiteGain(base: Filament | null | undefined, mm: number): [number, number, number] {
  if (!base || !(mm > EPS)) return [1, 1, 1];
  const { s } = filamentKM(base);
  return [1 + s[0] * mm, 1 + s[1] * mm, 1 + s[2] * mm];
}

function gainFor(
  white: LitWhite | undefined,
  layers: Layer[],
  filaments: Map<string, Filament>,
): [number, number, number] {
  if (white) return litWhiteGain(white.filamentId === null ? null : filaments.get(white.filamentId), white.mm);
  const bottom = layers.find((l) => l.thickness > EPS && filaments.has(l.filamentId));
  return bottom ? litWhiteGain(filaments.get(bottom.filamentId), bottom.thickness) : [1, 1, 1];
}

export function resolveTdRgbT(f: Filament): [number, number, number] {
  if (f.tdRgbTransmissive) {
    return [
      Math.max(f.tdRgbTransmissive[0], 0.01),
      Math.max(f.tdRgbTransmissive[1], 0.01),
      Math.max(f.tdRgbTransmissive[2], 0.01),
    ];
  }
  if (f.tdRgb) {
    return [
      Math.max(f.tdRgb[0], 0.01),
      Math.max(f.tdRgb[1], 0.01),
      Math.max(f.tdRgb[2], 0.01),
    ];
  }
  const t = Math.max(f.td, 0.01);
  return [t, t, t];
}

function clampedPow(base: number, exp: number): number {
  if (base <= 0) return 0;
  if (exp <= 0) return 1;
  return Math.pow(base, exp);
}

function blLayerT(
  sLin: RGB,
  td: [number, number, number],
  d: number,
): RGB {
  return {
    r: clampedPow(Math.max(sLin.r, EPS), d / td[0]),
    g: clampedPow(Math.max(sLin.g, EPS), d / td[1]),
    b: clampedPow(Math.max(sLin.b, EPS), d / td[2]),
  };
}

export function compositeStackBLTransmissive(
  layers: Layer[],
  filaments: Map<string, Filament>,
  illuminant: RGB,
): RGB {
  const ill = rgbToLinear(illuminant);
  let tR = 1;
  let tG = 1;
  let tB = 1;

  for (const layer of layers) {
    if (layer.thickness <= EPS) continue;
    const f = filaments.get(layer.filamentId);
    if (!f) continue;
    const sLin = rgbToLinear(f.color);
    const td = resolveTdRgbT(f);
    const t = blLayerT(sLin, td, layer.thickness);
    tR *= t.r;
    tG *= t.g;
    tB *= t.b;
  }

  return linearToRgb({ r: ill.r * tR, g: ill.g * tG, b: ill.b * tB });
}

export function cumulativeStackBLTransmissive(
  layers: Layer[],
  filaments: Map<string, Filament>,
  illuminant: RGB,
): RGB[] {
  const ill = rgbToLinear(illuminant);
  const out: RGB[] = [{ ...illuminant }];
  let tR = 1;
  let tG = 1;
  let tB = 1;

  for (const layer of layers) {
    if (layer.thickness <= EPS) {
      out.push(linearToRgb({ r: ill.r * tR, g: ill.g * tG, b: ill.b * tB }));
      continue;
    }
    const f = filaments.get(layer.filamentId);
    if (!f) {
      out.push(linearToRgb({ r: ill.r * tR, g: ill.g * tG, b: ill.b * tB }));
      continue;
    }
    const sLin = rgbToLinear(f.color);
    const td = resolveTdRgbT(f);
    const t = blLayerT(sLin, td, layer.thickness);
    tR *= t.r;
    tG *= t.g;
    tB *= t.b;
    out.push(linearToRgb({ r: ill.r * tR, g: ill.g * tG, b: ill.b * tB }));
  }

  return out;
}

// r is seen from the top of the stack, where the next layer goes
function addLayer(stack: LayerRT, layer: LayerRT): LayerRT {
  const bounce = 1 - stack.r * layer.r;
  return {
    t: (stack.t * layer.t) / bounce,
    r: layer.r + (layer.t * layer.t * stack.r) / bounce,
  };
}

export function compositeStackKMTransmissive(
  layers: Layer[],
  filaments: Map<string, Filament>,
  illuminant: RGB,
  white?: LitWhite,
): RGB {
  const steps = cumulativeStackKMTransmissive(layers, filaments, illuminant, white);
  return steps[steps.length - 1];
}

export function cumulativeStackKMTransmissive(
  layers: Layer[],
  filaments: Map<string, Filament>,
  illuminant: RGB,
  white?: LitWhite,
): RGB[] {
  const ill = rgbToLinear(illuminant);
  const gain = gainFor(white, layers, filaments);
  const out: RGB[] = [{ ...illuminant }];
  let r: LayerRT = { r: 0, t: 1 };
  let g: LayerRT = { r: 0, t: 1 };
  let b: LayerRT = { r: 0, t: 1 };
  for (const layer of layers) {
    const f = filaments.get(layer.filamentId);
    if (f && layer.thickness > EPS) {
      const { k, s } = filamentKM(f);
      r = addLayer(r, layerRT(k[0], s[0], layer.thickness));
      g = addLayer(g, layerRT(k[1], s[1], layer.thickness));
      b = addLayer(b, layerRT(k[2], s[2], layer.thickness));
    }
    out.push(
      linearToRgb({
        r: ill.r * r.t * gain[0],
        g: ill.g * g.t * gain[1],
        b: ill.b * b.t * gain[2],
      }),
    );
  }
  return out;
}
