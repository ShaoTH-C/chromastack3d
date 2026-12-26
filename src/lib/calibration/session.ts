import type { Filament } from '../color/mixing';
import { NOZZLES } from '../slicer';
import { CARD_VERSION, type CardSpec } from './card';
import { CARDS_KEY } from './cardsKey';

const KEEP = 4;

export const sameCard = (a: CardSpec, b: CardSpec) => JSON.stringify(a) === JSON.stringify(b);

const isId = (v: unknown) => typeof v === 'string';

function isCard(value: unknown): value is CardSpec {
  const c = value as CardSpec | null;
  return (
    !!c &&
    c.v === CARD_VERSION &&
    isId(c.baseId) &&
    Array.isArray(c.slots) &&
    c.slots.every((id) => id === null || isId(id)) &&
    Array.isArray(c.mark) &&
    c.mark.every(isId) &&
    (c.nozzle === undefined || NOZZLES.includes(c.nozzle))
  );
}

// used to be a single card
const asCards = (value: unknown) => (Array.isArray(value) ? value : [value]).filter(isCard);

function write(cards: CardSpec[]) {
  try {
    localStorage.setItem(CARDS_KEY, JSON.stringify(cards.slice(0, KEEP)));
  } catch {
    // private mode
  }
}

export function printedCards(): CardSpec[] {
  try {
    return asCards(JSON.parse(localStorage.getItem(CARDS_KEY) ?? 'null'));
  } catch {
    return [];
  }
}

export function savePrintedCard(spec: CardSpec): void {
  write([spec, ...printedCards().filter((c) => !sameCard(c, spec))]);
}

export function addPrintedCards(value: unknown): void {
  const mine = printedCards();
  const more = asCards(value).filter((c) => !mine.some((m) => sameCard(m, c)));
  if (more.length > 0) write([...mine, ...more]);
}

export function loadPrintedCards(filaments: Map<string, Filament>): CardSpec[] {
  return printedCards().filter((c) => [c.baseId, ...c.mark, ...c.slots].every((id) => !id || filaments.has(id)));
}
