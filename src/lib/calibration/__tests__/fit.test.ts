import { describe, expect, it } from 'vitest';
import cardStacks from './fixtures/card-stacks.json';
import boards from '../../color/__tests__/fixtures/pla-basic-stacks.json';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { hexToRgb, linearToRgb, rgbToLab } from '../../color/conversion';
import { deltaE2000 } from '../../color/deltaE';
import { SRGB_TO_P3, times } from '../../color/p3';
import { compositeStackKM, type Filament, type Layer } from '../../color/mixing';
import { findMarks } from '../../camera/marks';
import { readCard } from '../../camera/readCard';
import { renderCard } from '../../camera/__tests__/synth';
import { STACK_LAYERS, layoutCard, makeCardSpec, stackReflectance } from '../card';
import { fitCard, hasReference, judge, type FitResult, type PatchObservation } from '../fit';

type Triple = [number, number, number];
const lib = new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const W = 'bambu-white';
const guessed = (id: string): Filament => ({ ...lib.get(id)!, km: undefined });
const spools = (ids: string[], unknown: string[]) =>
  new Map<string, Filament>(ids.map((id) => [id, unknown.includes(id) ? guessed(id) : lib.get(id)!]));
const applied = (start: Map<string, Filament>, fit: FitResult) => {
  const out = new Map(start);
  for (const s of fit.spools) out.set(s.id, { ...start.get(s.id)!, km: s.km });
  return out;
};

const CMY = ['bambu-cyan', 'bambu-magenta', 'bambu-yellow'];
const cmyw = [W, ...CMY];
const layout = layoutCard(makeCardSpec(cmyw, W, lib)!);
const whiteStack = new Array<string>(STACK_LAYERS).fill(W);

function trueRatios(ids: string[], truth: Map<string, Filament>, camera?: (r: Triple) => Triple): PatchObservation[] {
  const white = stackReflectance(whiteStack, W, truth);
  return layoutCard(makeCardSpec(ids, W, truth)!).patches.map((p) => {
    const r = stackReflectance(p.stack, W, truth);
    const ratio: Triple = [r[0] / white[0], r[1] / white[1], r[2] / white[2]];
    return { stack: p.stack, ratio: camera ? camera(ratio) : ratio };
  });
}

function heldOut(ids: string[], got: Map<string, Filament>, truth: Map<string, Filament>) {
  let sum = 0;
  let n = 0;
  for (let code = 0; code < ids.length ** STACK_LAYERS; code += 7) {
    const stack: string[] = [];
    for (let i = 0, c = code; i < STACK_LAYERS; i++, c = Math.floor(c / ids.length)) stack.push(ids[c % ids.length]);
    const lab = (f: Map<string, Filament>) => {
      const [r, g, b] = stackReflectance(stack, W, f);
      return rgbToLab(linearToRgb({ r, g, b }));
    };
    sum += deltaE2000(lab(got), lab(truth));
    n++;
  }
  return sum / n;
}

describe('fitCard on exact measurements', () => {
  const start = spools(cmyw, CMY);
  const fit = fitCard({ baseId: W, filaments: start, observations: trueRatios(cmyw, lib) });

  it('turns three guessed spools into ones that predict other stacks', () => {
    expect(heldOut(cmyw, start, lib)).toBeGreaterThan(6);
    expect(heldOut(cmyw, applied(start, fit), lib)).toBeLessThan(1);
    expect(fit.meanBefore).toBeGreaterThan(6);
    expect(fit.meanAfter).toBeLessThan(0.5);
  });

  it('says that nothing on the card told the camera from the plastic', () => {
    expect(hasReference(cmyw, W, start)).toBe(false);
    expect([fit.verdict, fit.reason]).toEqual(['usable', 'noReference']);
  });

  it('recovers absorption and scattering where the card can see them', () => {
    const cyan = fit.spools.find((s) => s.id === 'bambu-cyan')!.km;
    const truth = lib.get('bambu-cyan')!.km!;
    expect(cyan.k[0] / truth.k[0]).toBeGreaterThan(0.8);
    expect(cyan.k[0] / truth.k[0]).toBeLessThan(1.25);
    expect(cyan.s[2] / truth.s[2]).toBeGreaterThan(0.7);
    expect(cyan.s[2] / truth.s[2]).toBeLessThan(1.4);
  });

  it('leaves the camera alone without a reference colour', () => {
    expect(fit.camera).toEqual({ gamma: 1, mix: 0 });
  });

  it.skipIf(process.env.CI)('takes well under a second', () => {
    const t = performance.now();
    fitCard({ baseId: W, filaments: start, observations: trueRatios(cmyw, lib) });
    expect(performance.now() - t).toBeLessThan(400);
  });
});

describe('fitCard with a phone in the way', () => {
  const phone = (r: Triple): Triple => {
    const sum = r[0] + r[1] + r[2];
    return r.map((v) => Math.pow(v * (1 - 3 * 0.04) + 0.04 * sum, 1.25)) as Triple;
  };

  it('uses measured spools to work out the tone curve, then fits the unknown one', () => {
    const start = spools(cmyw, ['bambu-magenta']);
    const fit = fitCard({ baseId: W, filaments: start, observations: trueRatios(cmyw, lib, phone) });
    expect(fit.camera.gamma).toBeGreaterThan(1.15);
    expect(fit.camera.gamma).toBeLessThan(1.35);
    expect(heldOut(cmyw, applied(start, fit), lib)).toBeLessThan(1.5);
    expect(heldOut(cmyw, start, lib)).toBeGreaterThan(3);
  });

  it('barely moves spools that were right already', () => {
    const fit = fitCard({ baseId: W, filaments: lib, observations: trueRatios(cmyw, lib, phone) });
    expect(heldOut(cmyw, applied(lib, fit), lib)).toBeLessThan(0.7);
    expect([fit.verdict, fit.reason]).toEqual(['good', 'ok']);
  });
});

describe('fitCard on what a phone photo is like', () => {
  const start = spools(cmyw, CMY);
  const table: Triple = [0.2, 0.1, 0.06];
  const on = (stack: string[], under: Triple) =>
    under.map((v, c) => stackReflectance(stack, W, lib, v)[c]) as Triple;

  it('takes ratios in Display P3', () => {
    const white = times(SRGB_TO_P3, stackReflectance(whiteStack, W, lib));
    const observations = layout.patches.map((p) => {
      const r = times(SRGB_TO_P3, stackReflectance(p.stack, W, lib));
      return { stack: p.stack, ratio: r.map((v, c) => v / white[c]) as Triple };
    });
    const fit = fitCard({ baseId: W, filaments: start, observations, p3: true });
    expect(heldOut(cmyw, applied(start, fit), lib)).toBeLessThan(1);
    expect(heldOut(cmyw, applied(start, fitCard({ baseId: W, filaments: start, observations })), lib)).toBeGreaterThan(1.5);
  });

  it('allows for a dark table showing through the card', () => {
    const white = on(whiteStack, table);
    const around = table.map((v, c) => v / white[c]) as Triple;
    const observations = layout.patches.map((p) => ({
      stack: p.stack,
      ratio: on(p.stack, table).map((v, c) => v / white[c]) as Triple,
    }));
    const error = (seen?: Triple) =>
      heldOut(cmyw, applied(start, fitCard({ baseId: W, filaments: start, observations, around: seen })), lib);
    expect(error(around)).toBeLessThan(1);
    expect(error()).toBeGreaterThan(1.5);
  });

  it('takes a full channel as "at least this much"', () => {
    const full = trueRatios(cmyw, lib).map((o) => ({
      ...o,
      ratio: o.ratio.map((v) => Math.min(v, 0.8)) as Triple,
      clipped: o.ratio.map((v) => v > 0.8),
    }));
    expect(full.filter((o) => o.clipped.includes(true)).length).toBeGreaterThan(15);
    const error = (observations: PatchObservation[]) =>
      heldOut(cmyw, applied(start, fitCard({ baseId: W, filaments: start, observations })), lib);
    expect(error(full)).toBeLessThan(0.6 * error(full.map(({ stack, ratio }) => ({ stack, ratio }))));
  });
});

describe('fitCard through a photo', () => {
  it('goes from a tilted, tinted, noisy shot to spools that predict within ΔE 3', () => {
    const photo = renderCard(layout, lib, {
      width: 640,
      height: 480,
      corners: [
        { x: 60, y: 120 },
        { x: 585, y: 85 },
        { x: 610, y: 365 },
        { x: 35, y: 395 },
      ],
      light: [0.65, 1],
      cast: [1, 0.92, 0.75],
      noise: 0.01,
      seed: 3,
    });
    const reading = readCard(photo, layout, findMarks(photo, layout)!);
    const start = spools(cmyw, CMY);
    const observations = layout.patches
      .map((p, i) => ({ stack: p.stack, ratio: reading.patches[i].ratio, skip: reading.patches[i].skip }))
      .filter((o) => !o.skip);
    expect(observations.length).toBeGreaterThan(40);
    const fit = fitCard({ baseId: W, filaments: start, observations });
    expect(heldOut(cmyw, applied(start, fit), lib)).toBeLessThan(3);
    expect(fit.verdict).not.toBe('retake');
  });
});

describe('fitCard on photographed boards', () => {
  it.each(cardStacks.boards.map((b, i) => [b.name, i] as const))('%s: 45 stacks predict the rest', (_, i) => {
    const card = cardStacks.boards[i];
    const board = boards.boards[i];
    const colors = card.filaments.filter((id) => id !== card.base);
    const start = spools(card.filaments, colors);
    const observations = card.patches.map(([digits, ratio]) => ({
      stack: [...(digits as string)].map((d) => card.filaments[Number(d)]),
      ratio: ratio as Triple,
    }));
    const fit = fitCard({ baseId: card.base, filaments: start, observations, baseMm: card.baseMm });
    const score = (f: Map<string, Filament>) => {
      const [r, g, b] = board.backing;
      const plate = compositeStackKM([{ filamentId: card.base, thickness: board.baseMm }], f, linearToRgb({ r, g, b }));
      const errors = board.stacks.map(([digits, hex]) => {
        const layers: Layer[] = [...digits].map((d) => ({ filamentId: board.filaments[Number(d)], thickness: board.layerMm }));
        return deltaE2000(rgbToLab(compositeStackKM(layers, f, plate)), rgbToLab(hexToRgb(hex)));
      });
      return errors.reduce((s, e) => s + e, 0) / errors.length;
    };
    expect(score(start)).toBeGreaterThan(6);
    expect(score(applied(start, fit))).toBeLessThan(3.5);
    expect(fit.meanAfter).toBeLessThan(2.5);
    expect([fit.verdict, fit.reason]).toEqual(['usable', 'noReference']);
  });
});

describe('fitCard when things go wrong', () => {
  it('shrugs off one bad patch', () => {
    const start = spools(cmyw, CMY);
    const observations = trueRatios(cmyw, lib);
    observations[9] = { ...observations[9], ratio: [0.05, 0.9, 0.05] };
    const fit = fitCard({ baseId: W, filaments: start, observations });
    expect(fit.patches[9].outlier).toBe(true);
    expect(fit.patches.filter((p) => p.outlier)).toHaveLength(1);
    expect(heldOut(cmyw, applied(start, fit), lib)).toBeLessThan(1.5);
    expect(fit.verdict).toBe('usable');
    expect(fit.reason).toBe('outliers');
  });

  it('works with three spools', () => {
    const ids = [W, 'bambu-red', 'bambu-blue'];
    const start = spools(ids, ['bambu-red', 'bambu-blue']);
    const fit = fitCard({ baseId: W, filaments: start, observations: trueRatios(ids, lib) });
    expect(heldOut(ids, applied(start, fit), lib)).toBeLessThan(1.5);
  });

  it('works with two spools', () => {
    const ids = [W, 'bambu-black'];
    const start = spools(ids, ['bambu-black']);
    const fit = fitCard({ baseId: W, filaments: start, observations: trueRatios(ids, lib) });
    expect(heldOut(ids, applied(start, fit), lib)).toBeLessThan(2);
  });

  it('keeps two near-identical spools apart and sane', () => {
    const twin: Filament = { ...lib.get('bambu-cyan')!, id: 'cyan-2', km: { k: [7.3, 2.0, 0.19], s: [0.8, 1.2, 1.45] } };
    const truth = new Map(lib).set(twin.id, twin);
    const ids = [W, 'bambu-cyan', 'cyan-2', 'bambu-yellow'];
    const start = new Map(ids.map((id) => [id, id === W ? truth.get(id)! : { ...truth.get(id)!, km: undefined }]));
    const fit = fitCard({ baseId: W, filaments: start, observations: trueRatios(ids, truth) });
    for (const s of fit.spools) {
      for (const v of [...s.km.k, ...s.km.s]) expect(Number.isFinite(v) && v >= 0 && v < 400).toBe(true);
    }
    expect(heldOut(ids, applied(start, fit), truth)).toBeLessThan(1.5);
  });

  it('asks for a new photo when most of the card is unusable', () => {
    const fit = fitCard({ baseId: W, filaments: lib, observations: trueRatios(cmyw, lib).slice(0, 6) });
    expect(fit.verdict).toBe('retake');
    expect(fit.reason).toBe('fewPatches');
    expect(fit.spools.find((s) => s.id === 'bambu-cyan')!.km).toEqual(lib.get('bambu-cyan')!.km);
  });

  it('asks for a new photo when the patches are from some other card', () => {
    const observations = trueRatios(cmyw, lib).map((o, i, all) => ({ ...o, ratio: all[(i * 7 + 3) % all.length].ratio }));
    const fit = fitCard({ baseId: W, filaments: spools(cmyw, CMY), observations });
    expect([fit.verdict, fit.reason]).toEqual(['retake', 'wrongCard']);
  });

  it.each<[string, string[]]>([
    ['guessed', ['bambu-red', 'bambu-blue']],
    ['built-in', []],
  ])('asks for the card and the slots when two %s spools swapped slots', (_, unknown) => {
    const ids = [W, 'bambu-red', 'bambu-blue'];
    const printed = new Map(lib)
      .set('bambu-red', { ...lib.get('bambu-blue')!, id: 'bambu-red' })
      .set('bambu-blue', { ...lib.get('bambu-red')!, id: 'bambu-blue' });
    const fit = fitCard({ baseId: W, filaments: spools(ids, unknown), observations: trueRatios(ids, printed) });
    expect([fit.verdict, fit.reason]).toEqual(['retake', 'wrongCard']);
  });

  it('asks to turn off the filters when the photo has a tone curve no phone should have', () => {
    const curve = (r: Triple) => r.map((v) => Math.pow(v, 2.2)) as Triple;
    const fit = fitCard({ baseId: W, filaments: lib, observations: trueRatios(cmyw, lib, curve) });
    expect(fit.camera.gamma).toBeGreaterThan(1.7);
    expect([fit.verdict, fit.reason]).toEqual(['retake', 'camera']);
  });
});

describe('one card after another', () => {
  const printed = new Map(lib);
  for (const id of CMY) {
    const { k, s } = lib.get(id)!.km!;
    printed.set(id, { ...lib.get(id)!, km: { k: k.map((v) => v * 1.4) as Triple, s } });
  }
  const observations = trueRatios(cmyw, printed);
  const taken = (from: Map<string, Filament>, fit: FitResult) =>
    new Map([...applied(from, fit)].map(([id, f]) => [id, { ...f, calibratedAt: 1 }]));
  const kOf = (fit: FitResult) => fit.spools.flatMap((s) => s.km.k);
  const once = fitCard({ baseId: W, filaments: lib, observations });

  it('does not walk away from the shipped values', () => {
    const twice = fitCard({ baseId: W, filaments: taken(lib, once), observations });
    const shipped = cmyw.flatMap((id) => lib.get(id)!.km!.k);
    expect(Math.max(...kOf(once).map((v, i) => v / shipped[i]))).toBeGreaterThan(1.03);
    kOf(twice).forEach((v, i) => expect(v / kOf(once)[i]).toBeCloseTo(1, 2));
    expect(twice.spools[1].before).toEqual(once.spools[1].km);
  });

  it('holds a recoloured spool to its own values, it is no reference either', () => {
    const own = new Map(taken(lib, once));
    for (const id of CMY) own.set(id, { ...own.get(id)!, hex: '#123456' });
    expect(hasReference(cmyw, W, own)).toBe(false);
  });
});

describe('what counts as a reference', () => {
  const own: Filament = { ...guessed('bambu-red'), id: 'own-red', km: lib.get('bambu-red')!.km, calibratedAt: 1 };
  const all = new Map(lib).set(own.id, own);

  it('is a built-in colour spool, not the base and not a spool from an earlier card', () => {
    expect(hasReference([W, 'bambu-cyan'], W, all)).toBe(true);
    expect(hasReference([W], W, all)).toBe(false);
    expect(hasReference([W, 'own-red'], W, all)).toBe(false);
    expect(hasReference([W, 'bambu-cyan'], W, spools(cmyw, CMY))).toBe(false);
  });

  it('leaves the camera alone with only a calibrated spool of my own on the card', () => {
    const ids = [W, 'own-red'];
    const fit = fitCard({ baseId: W, filaments: all, observations: trueRatios(ids, all) });
    expect(fit.camera).toEqual({ gamma: 1, mix: 0 });
    expect([fit.verdict, fit.reason]).toEqual(['usable', 'noReference']);
  });
});

describe('the verdict', () => {
  const fine = { patches: 45, outliers: 0, meanKept: 1, camera: { gamma: 1.1, mix: 0.02 }, reference: true, mismatch: 5 };

  it.each([
    [{}, 'good', 'ok'],
    [{ reference: false }, 'usable', 'noReference'],
    [{ meanKept: 4 }, 'usable', 'residual'],
    [{ outliers: 2 }, 'usable', 'outliers'],
    [{ camera: { gamma: 1.8, mix: 0 } }, 'retake', 'camera'],
    [{ camera: { gamma: 0.5, mix: 0 } }, 'retake', 'camera'],
    [{ camera: { gamma: 1, mix: -0.2 } }, 'retake', 'camera'],
    [{ meanKept: 7 }, 'retake', 'residual'],
    [{ outliers: 7 }, 'retake', 'outliers'],
    [{ outliers: 19 }, 'retake', 'wrongCard'],
    [{ mismatch: 31 }, 'retake', 'wrongCard'],
    [{ patches: 7 }, 'retake', 'fewPatches'],
    [{ reference: false, outliers: 1, meanKept: 4 }, 'usable', 'outliers'],
    [{ reference: false, meanKept: 4 }, 'usable', 'residual'],
    [{ outliers: 7, camera: { gamma: 2, mix: 0 } }, 'retake', 'outliers'],
    [{ meanKept: 7, mismatch: 40 }, 'retake', 'wrongCard'],
    [{ patches: 7, mismatch: 40 }, 'retake', 'fewPatches'],
  ] as const)('%o is %s, %s', (change, verdict, reason) => {
    expect(judge({ ...fine, ...change })).toEqual({ verdict, reason });
  });
});
