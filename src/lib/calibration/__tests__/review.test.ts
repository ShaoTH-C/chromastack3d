import { describe, expect, it } from 'vitest';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { filamentKM } from '../../color/km';
import type { Filament, KMCoefficients } from '../../color/mixing';
import type { FitResult } from '../fit';
import { spoolChanges } from '../review';

const W = 'bambu-white';
const own: Filament = { ...DEFAULT_FILAMENTS.find((f) => f.id === 'bambu-red')!, id: 'own-red', km: undefined };
const filaments = new Map<string, Filament>([...DEFAULT_FILAMENTS, own].map((f) => [f.id, f]));
const darker = (km: KMCoefficients, by: number): KMCoefficients => ({
  k: [km.k[0] * by, km.k[1] * by, km.k[2] * by],
  s: km.s,
});

function fitted(changes: Record<string, number>, library = filaments): FitResult {
  const spools = Object.entries(changes).map(([id, by]) => {
    const f = library.get(id);
    const before: KMCoefficients = f ? filamentKM(f) : { k: [1, 1, 1], s: [1, 1, 1] };
    return { id, before, km: darker(before, by) };
  });
  return {
    spools,
    patches: [],
    meanBefore: 0,
    maxBefore: 0,
    meanAfter: 0,
    maxAfter: 0,
    verdict: 'good',
    reason: 'ok',
    camera: { gamma: 1, mix: 0 },
  };
}

describe('what a fit changes', () => {
  const changes = spoolChanges(
    fitted({ [W]: 1, 'bambu-cyan': 1.03, 'bambu-magenta': 3, 'own-red': 3, 'left-the-library': 2 }),
    W,
    filaments,
  );
  const of = (id: string) => changes.find((c) => c.id === id)!;

  it('has a row for every spool that is still there', () => {
    expect(changes.map((c) => c.id)).toEqual([W, 'bambu-cyan', 'bambu-magenta', 'own-red']);
  });

  it('leaves a built-in spool alone when one photo would move it far', () => {
    expect(of(W).moved).toBe(0);
    expect(of('bambu-cyan').moved).toBeLessThan(2);
    expect(of('bambu-cyan').doubtful).toBe(false);
    expect(of('bambu-magenta').moved).toBeGreaterThan(5);
    expect(of('bambu-magenta').doubtful).toBe(true);
  });

  it('counts a built-in spool from the shipped values, not from the last card', () => {
    const magenta = filaments.get('bambu-magenta')!;
    const twice = new Map(filaments).set(magenta.id, { ...magenta, km: darker(magenta.km!, 1.3), calibratedAt: 1 });
    const [change] = spoolChanges(fitted({ 'bambu-magenta': 1.3 }, twice), W, twice);
    const step = spoolChanges(fitted({ 'bambu-magenta': 1.3 }), W, filaments)[0].moved;
    expect(step).toBeLessThan(4);
    expect(change.moved).toBeGreaterThan(step + 1);
    expect(change.doubtful).toBe(true);
  });

  it('lets a spool of my own move as far as the card says', () => {
    expect(of('own-red').moved).toBeGreaterThan(5);
    expect(of('own-red').doubtful).toBe(false);
  });
});
