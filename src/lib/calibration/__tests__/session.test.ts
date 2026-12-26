import { describe, expect, it } from 'vitest';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import type { Filament } from '../../color/mixing';
import { makeCardSpec } from '../card';
import { addPrintedCards, loadPrintedCards, printedCards, sameCard, savePrintedCard } from '../session';

const lib = new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const W = 'bambu-white';
const KEY = 'chromastack/calibration-card';
const card = (...colors: (string | null)[]) => makeCardSpec([W, ...colors], W, lib)!;

describe('printed cards', () => {
  it('come back the way they were printed', () => {
    const spec = makeCardSpec([W, 'bambu-red', null, 'bambu-blue'], W, lib)!;
    savePrintedCard(spec);
    expect(loadPrintedCards(lib)).toEqual([spec]);
  });

  it('keep the earlier ones when another is printed, latest first', () => {
    const [first, second] = [card('bambu-cyan', 'bambu-magenta', 'bambu-yellow'), card('bambu-red', 'bambu-blue')];
    savePrintedCard(first);
    savePrintedCard(second);
    expect(loadPrintedCards(lib)).toEqual([second, first]);
    savePrintedCard(first);
    expect(loadPrintedCards(lib)).toEqual([first, second]);
  });

  it('are no more than four', () => {
    const colors = ['bambu-cyan', 'bambu-magenta', 'bambu-yellow', 'bambu-red', 'bambu-blue', 'bambu-green'];
    for (const id of colors) savePrintedCard(card(id));
    const kept = loadPrintedCards(lib);
    expect(kept).toHaveLength(4);
    expect(sameCard(kept[0], card('bambu-green'))).toBe(true);
    expect(kept.some((c) => sameCard(c, card('bambu-cyan')))).toBe(false);
  });

  it('of two nozzles are two cards', () => {
    const slots = [W, 'bambu-red', null, null];
    const [fine, stock] = [makeCardSpec(slots, W, lib, 0.2)!, makeCardSpec(slots, W, lib)!];
    savePrintedCard(stock);
    savePrintedCard(fine);
    expect(loadPrintedCards(lib)).toEqual([fine, stock]);
    addPrintedCards([{ ...stock, nozzle: 0.5 }]);
    expect(printedCards()).toEqual([fine, stock]);
  });

  it('read the single card an earlier version stored', () => {
    const spec = card('bambu-red');
    localStorage.setItem(KEY, JSON.stringify(spec));
    expect(loadPrintedCards(lib)).toEqual([spec]);
    savePrintedCard(card('bambu-blue'));
    expect(loadPrintedCards(lib)).toEqual([card('bambu-blue'), spec]);
  });

  it('from a backup go behind the ones printed here', () => {
    const [mine, theirs] = [card('bambu-red'), card('bambu-blue')];
    savePrintedCard(mine);
    addPrintedCards([theirs, mine, { v: 1 }, { ...theirs, mark: [null] }, 'x']);
    expect(printedCards()).toEqual([mine, theirs]);
    addPrintedCards(undefined);
    expect(printedCards()).toEqual([mine, theirs]);
  });

  it('drop a card when one of its spools has left the library', () => {
    savePrintedCard(card('bambu-red'));
    savePrintedCard(card('bambu-blue'));
    const without = new Map(lib);
    without.delete('bambu-red');
    expect(loadPrintedCards(without)).toEqual([card('bambu-blue')]);
  });

  it('ignore junk in storage', () => {
    localStorage.setItem(KEY, '{"v":1,"slots":3}');
    expect(loadPrintedCards(lib)).toEqual([]);
    localStorage.setItem(KEY, 'not json');
    expect(loadPrintedCards(lib)).toEqual([]);
    localStorage.setItem(KEY, '[null, 3, {"v":1}]');
    expect(loadPrintedCards(lib)).toEqual([]);
  });
});
