import { describe, expect, it } from 'vitest';
import { addLayer, bandLayers, moveBand, resizeBand, sameStack, type StackGrid } from '../stackEdit';
import type { Layer } from '../color/mixing';
import { columnOnGrid } from '../export/printPlan';

const L = (filamentId: string, thickness: number): Layer => ({ filamentId, thickness });
const UP: StackGrid = { step: 0.08, printFlipped: false, hasBase: true };
const DOWN: StackGrid = { step: 0.08, printFlipped: true, hasBase: true };
const BARE: StackGrid = { step: 0.08, printFlipped: false, hasBase: false };

const WIDE: StackGrid = { step: 0.16, nozzle: 0.8, printFlipped: false, hasBase: true };

const STACK = [L('W', 0.84), L('C', 0.16), L('M', 0.08)];

describe('band edits', () => {
  it('counts printed layers, the 0.2 mm one included', () => {
    expect(STACK.map((_, i) => bandLayers(STACK, i, UP))).toEqual([9, 2, 1]);
    const down = [L('W', 0.8), L('C', 0.16), L('M', 0.28)];
    expect(down.map((_, i) => bandLayers(down, i, DOWN))).toEqual([10, 2, 2]);
  });

  it('adds and removes single layers', () => {
    expect(resizeBand(STACK, 1, 1, UP)[1]).toEqual(L('C', 0.24));
    expect(resizeBand(STACK, 2, -1, UP)).toEqual([L('W', 0.84), L('C', 0.16)]);
  });

  it('a removed band joins its neighbours when they match', () => {
    const s = [L('W', 0.84), L('C', 0.08), L('M', 0.08), L('C', 0.16)];
    expect(resizeBand(s, 2, -1, UP)).toEqual([L('W', 0.84), L('C', 0.24)]);
  });

  it('stacks a new layer on top, or thickens the top band', () => {
    expect(addLayer(STACK, 'Y', UP)[3]).toEqual(L('Y', 0.08));
    expect(addLayer(STACK, 'M', UP)).toEqual([L('W', 0.84), L('C', 0.16), L('M', 0.16)]);
    expect(addLayer([L('W', 0.84)], 'W', UP)).toEqual([L('W', 0.84), L('W', 0.08)]);
  });

  it('leaves nothing when the last band of a stack without a base goes', () => {
    expect(resizeBand([L('C', 0.2)], 0, -1, BARE)).toEqual([]);
  });

  it('face down, a color under a base that stood alone puts the base back on the layers', () => {
    const layers = addLayer([L('W', 0.92)], 'C', DOWN);
    expect(layers).toEqual([L('W', 0.88), L('C', 0.2)]);
    expect(columnOnGrid(layers, { baseFilamentId: 'W', printFlipped: true }, 0.08)).toBe(true);
    expect(addLayer([L('W', 0.8)], 'C', DOWN)).toEqual([L('W', 0.8), L('C', 0.2)]);
  });

  it('knows a stack that came back to where it started', () => {
    const more = resizeBand(STACK, 1, 1, UP);
    expect(sameStack(more, STACK)).toBe(false);
    expect(sameStack(resizeBand(more, 1, -1, UP), STACK)).toBe(true);
    expect(sameStack(STACK.slice(0, 2), STACK)).toBe(false);
    expect(sameStack([L('W', 0.84), L('M', 0.16), L('M', 0.08)], STACK)).toBe(false);
  });

  it('never moves the base or anything below it', () => {
    expect(moveBand(STACK, 0, 1, UP)).toBe(STACK);
    expect(moveBand(STACK, 1, -1, UP)).toBe(STACK);
    expect(moveBand(STACK, 2, 1, UP)).toBe(STACK);
    expect(moveBand(STACK, 1, 1, UP)).toEqual([L('W', 0.84), L('M', 0.08), L('C', 0.16)]);
  });

  it.each([
    ['upright', UP, [L('W', 0.84), L('C', 0.16)]],
    ['face down', DOWN, [L('W', 0.8), L('C', 0.2)]],
    ['no base', BARE, [L('C', 0.2)]],
    ['0.8 nozzle', WIDE, [L('W', 0.88), L('C', 0.32)]],
    ['0.8 nozzle, face down', { ...WIDE, printFlipped: true }, [L('W', 0.8), L('C', 0.4)]],
  ] as const)('any run of edits stays printable: %s', (_, g, start) => {
    const ids = ['W', 'C', 'M', 'Y'];
    let layers: Layer[] = [...start];
    let seed = 3;
    const pick = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let k = 0; k < 300; k++) {
      const i = pick(layers.length || 1);
      if (layers.length < 2 || pick(3) === 0) layers = addLayer(layers, ids[pick(4)], g);
      else if (pick(2)) layers = moveBand(layers, i, pick(2) ? 1 : -1, g);
      else if (!g.hasBase || i > 0) layers = resizeBand(layers, i, pick(2) ? 1 : -1, g);
      const column = { baseFilamentId: g.hasBase ? 'W' : null, printFlipped: g.printFlipped };
      expect(columnOnGrid(layers, column, g.step, g.nozzle)).toBe(true);
    }
  });
});
