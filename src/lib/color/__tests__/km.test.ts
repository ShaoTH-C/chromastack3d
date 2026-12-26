import { describe, expect, it } from 'vitest';
import boards from './fixtures/pla-basic-stacks.json';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { hexToRgb, linearToRgb, rgbToLab, rgbToLinear } from '../conversion';
import { deltaE2000 } from '../deltaE';
import { filamentKM, layerRT, mixKM, overlay, slabOver, solidColor } from '../km';
import {
  compositeStackKM,
  compositeStackKMTransmissive,
  type Filament,
  type Layer,
} from '../mixing';

const byId = (list: Filament[]) => new Map(list.map((f) => [f.id, f]));

function boardErrors(filaments: Map<string, Filament>, base: Map<string, Filament>) {
  return boards.boards.map((b) => {
    const [r, g, bl] = b.backing;
    const plate = compositeStackKM(
      [{ filamentId: 'bambu-white', thickness: b.baseMm }],
      base,
      linearToRgb({ r, g, b: bl }),
    );
    const errors = b.stacks.map(([digits, hex]) => {
      const layers: Layer[] = [...digits].map((d) => ({
        filamentId: b.filaments[Number(d)],
        thickness: b.layerMm,
      }));
      const predicted = compositeStackKM(layers, filaments, plate);
      return deltaE2000(rgbToLab(predicted), rgbToLab(hexToRgb(hex)));
    });
    return errors.reduce((s, e) => s + e, 0) / errors.length;
  });
}

describe('measured PLA Basic stacks', () => {
  const measured = byId(DEFAULT_FILAMENTS);

  it('are predicted by the default library', () => {
    const [cmyw, rybw, eight] = boardErrors(measured, measured);
    expect(cmyw).toBeLessThan(3);
    expect(rybw).toBeLessThan(3.5);
    expect(eight).toBeLessThan(5);
  });

  it('are predicted roughly from hex and TD alone', () => {
    const guessed = byId(DEFAULT_FILAMENTS.map((f) => ({ ...f, km: undefined })));
    for (const e of boardErrors(guessed, measured)) expect(e).toBeLessThan(13);
  });
});

describe('layerRT', () => {
  it('loses no light without absorption', () => {
    const { r, t } = layerRT(0, 2, 0.5);
    expect(r).toBeCloseTo(0.5, 10);
    expect(r + t).toBeCloseTo(1, 10);
  });

  it('is continuous as absorption goes to zero', () => {
    const none = layerRT(0, 2, 0.4);
    const trace = layerRT(1e-5, 2, 0.4);
    expect(trace.r).toBeCloseTo(none.r, 4);
    expect(trace.t).toBeCloseTo(none.t, 4);
  });

  it('is plain absorption without scattering', () => {
    expect(layerRT(3, 0, 0.5)).toEqual({ r: 0, t: Math.exp(-1.5) });
  });

  it('reaches the textbook K/S of a thick 50% gray', () => {
    expect(layerRT(0.25, 1, 100).r).toBeCloseTo(0.5, 6);
  });

  it('gives the same result in one layer or two', () => {
    const whole = overlay(layerRT(4, 1.5, 0.24), 0.7);
    const split = overlay(layerRT(4, 1.5, 0.08), overlay(layerRT(4, 1.5, 0.16), 0.7));
    expect(split).toBeCloseTo(whole, 10);
  });
});

describe('front-lit predictions', () => {
  it('stay where they were for the default base', () => {
    const lin = rgbToLinear(
      compositeStackKM([{ filamentId: 'bambu-white', thickness: 0.84 }], byId(DEFAULT_FILAMENTS), hexToRgb('#eeeeee')),
    );
    expect(lin.r).toBeCloseTo(0.8779, 3);
    expect(lin.g).toBeCloseTo(0.8851, 3);
    expect(lin.b).toBeCloseTo(0.8898, 3);
  });

  it('follow the closed form for a layer that only scatters', () => {
    const under = rgbToLinear(hexToRgb('#3a6ea5'));
    const s = [1.538, 2.151, 2.594];
    for (const mm of [0.2, 0.84, 1.48]) {
      const lin = rgbToLinear(
        compositeStackKM([{ filamentId: 'bambu-white', thickness: mm }], byId(DEFAULT_FILAMENTS), hexToRgb('#3a6ea5')),
      );
      [lin.r, lin.g, lin.b].forEach((v, ch) => {
        const x = s[ch] * mm;
        const u = [under.r, under.g, under.b][ch];
        expect(v).toBeCloseTo((x + u * (1 - x)) / (1 + x - x * u), 9);
      });
    }
  });
});

describe('back-lit stacks', () => {
  it('pass the same light from either side', () => {
    const map = byId(DEFAULT_FILAMENTS);
    const stack: Layer[] = [
      { filamentId: 'bambu-white', thickness: 0.4 },
      { filamentId: 'bambu-cyan', thickness: 0.16 },
      { filamentId: 'bambu-magenta', thickness: 0.08 },
      { filamentId: 'bambu-white', thickness: 0.24 },
    ];
    const white = { r: 1, g: 1, b: 1 };
    // one white for both, or each is judged by its own bottom layer
    const ref = { filamentId: 'bambu-white', mm: 0.4 };
    const front = rgbToLinear(compositeStackKMTransmissive(stack, map, white, ref));
    const back = rgbToLinear(compositeStackKMTransmissive([...stack].reverse(), map, white, ref));
    expect(back.r).toBeCloseTo(front.r, 10);
    expect(back.g).toBeCloseTo(front.g, 10);
    expect(back.b).toBeCloseTo(front.b, 10);
  });
});

describe('mixKM', () => {
  const cyan = filamentKM(DEFAULT_FILAMENTS[0]);
  const yellow = filamentKM(DEFAULT_FILAMENTS[2]);

  it('returns the filament itself for a share of 1', () => {
    expect(mixKM([{ km: cyan, share: 1 }])).toEqual(cyan);
  });

  it('turns cyan and yellow into green', () => {
    const mix = mixKM([
      { km: cyan, share: 0.5 },
      { km: yellow, share: 0.5 },
    ]);
    const { a, b } = rgbToLab(solidColor(mix));
    expect(a).toBeLessThan(-20);
    expect(b).toBeGreaterThan(10);
  });
});

describe('slabOver', () => {
  it('shows the backing through a thin slab and hides it behind a thick one', () => {
    const white = filamentKM(DEFAULT_FILAMENTS[4]);
    const dark = { r: 0.1, g: 0.1, b: 0.1 };
    const light = { r: 0.9, g: 0.9, b: 0.9 };
    expect(slabOver(white, 0.2, light).g - slabOver(white, 0.2, dark).g).toBeGreaterThan(0.2);
    expect(slabOver(white, 20, light).g - slabOver(white, 20, dark).g).toBeLessThan(0.02);
  });
});
