import type { SourceImage } from './contract';
import { labToPixel, pixelToLab, solverLightness } from './pixelLab';

// each -1 to 1
export interface Tone {
  brightness: number;
  contrast: number;
  saturation: number;
}

export interface Span {
  lo: number;
  hi: number;
}

const LIFT = 50;
const GAIN_MIN = 0.5;

export function adjustTone(src: SourceImage, tone: Tone): SourceImage {
  if (!tone.brightness && !tone.contrast && !tone.saturation) return src;
  const gain = 2 ** tone.contrast;
  const lift = tone.brightness * LIFT;
  const chroma = 1 + tone.saturation;
  const rgba = new Uint8ClampedArray(src.rgba);
  const lab = new Float32Array(3);
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue;
    pixelToLab(rgba[i], rgba[i + 1], rgba[i + 2], lab, 0);
    const l = Math.min(100, Math.max(0, (lab[0] - 50) * gain + 50 + lift));
    labToPixel(l, lab[1] * chroma, lab[2] * chroma, rgba, i);
  }
  return { rgba, width: src.width, height: src.height, name: src.name };
}

export function lightnessSpan(src: SourceImage): Span | null {
  const { rgba } = src;
  const hist = new Uint32Array(1001);
  let count = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const l = solverLightness(rgba[i], rgba[i + 1], rgba[i + 2]);
    hist[Math.min(1000, Math.max(0, Math.round(l * 10)))]++;
    count++;
  }
  if (count === 0) return null;
  const at = (share: number) => {
    let seen = 0;
    let bin = 0;
    while (bin < 1000 && seen + hist[bin] < share * count) seen += hist[bin++];
    return bin / 10;
  };
  return { lo: at(0.01), hi: at(0.99) };
}

export function fitTone(span: Span, range: Span): Pick<Tone, 'brightness' | 'contrast'> {
  if (span.lo >= range.lo && span.hi <= range.hi) return { brightness: 0, contrast: 0 };
  const width = span.hi - span.lo;
  const gain = width > 0 ? Math.min(1, Math.max(GAIN_MIN, (range.hi - range.lo) / width)) : 1;
  const up = range.lo - ((span.lo - 50) * gain + 50);
  const down = range.hi - ((span.hi - 50) * gain + 50);
  const lift = up <= down ? Math.min(down, Math.max(up, 0)) : (up + down) / 2;
  const round = (v: number) => Math.round(v * 100) / 100 + 0;
  return {
    brightness: round(Math.min(1, Math.max(-1, lift / LIFT))),
    contrast: round(Math.log2(gain)),
  };
}
