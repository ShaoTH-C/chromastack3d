import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyStorage, SAVE_DELAY_MS } from '../storage';

function fakeArea() {
  const kept = new Map<string, string>();
  const area = {
    full: false,
    writes: 0,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (area.full) throw new Error('QuotaExceededError');
      area.writes++;
      kept.set(k, v);
    },
    removeItem: (k: string) => void kept.delete(k),
  };
  return area;
}

const value = (n: number) => ({ state: { n }, version: 3 });

describe('lazyStorage', () => {
  let area: ReturnType<typeof fakeArea>;
  let refused: ReturnType<typeof vi.fn<() => void>>;
  let store: ReturnType<typeof lazyStorage>;

  beforeEach(() => {
    vi.useFakeTimers();
    area = fakeArea();
    refused = vi.fn<() => void>();
    store = lazyStorage(() => area as unknown as Storage, refused);
  });

  afterEach(() => vi.useRealTimers());

  it('writes once after the delay, the last value', () => {
    store.setItem('k', value(1));
    store.setItem('k', value(2));
    expect(area.getItem('k')).toBeNull();
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(area.writes).toBe(1);
    expect(JSON.parse(area.getItem('k')!)).toEqual(value(2));
  });

  it('keeps writing through a long drag', () => {
    for (let i = 0; i < 10; i++) {
      store.setItem('k', value(i));
      vi.advanceTimersByTime(SAVE_DELAY_MS / 2);
    }
    expect(area.writes).toBe(5);
  });

  it('reads back what is still waiting', () => {
    area.setItem('k', JSON.stringify(value(1)));
    expect(store.getItem('k')).toEqual(value(1));
    store.setItem('k', value(2));
    expect(store.waiting()).toBe(true);
    expect(store.getItem('k')).toEqual(value(2));
    store.flush();
    expect(store.waiting()).toBe(false);
    expect(JSON.parse(area.getItem('k')!)).toEqual(value(2));
  });

  it('a refused write is reported once and breaks nothing', () => {
    area.full = true;
    store.setItem('k', value(1));
    expect(() => store.flush()).not.toThrow();
    store.setItem('k', value(2));
    store.flush();
    expect(refused).toHaveBeenCalledOnce();
    area.full = false;
    store.setItem('k', value(3));
    store.flush();
    expect(JSON.parse(area.getItem('k')!)).toEqual(value(3));
    area.full = true;
    store.setItem('k', value(4));
    store.flush();
    expect(refused).toHaveBeenCalledTimes(2);
  });

  it('survives storage that cannot be read', () => {
    area.setItem('k', '{broken');
    expect(store.getItem('k')).toBeNull();
    const blocked = lazyStorage(() => {
      throw new Error('SecurityError');
    }, refused);
    expect(blocked.getItem('k')).toBeNull();
    blocked.setItem('k', value(1));
    blocked.flush();
    blocked.removeItem('k');
    expect(refused).toHaveBeenCalledOnce();
  });

  it('saves nothing set quietly, and nothing at all once stopped', () => {
    store.quietly(() => store.setItem('k', value(1)));
    expect(store.waiting()).toBe(false);
    store.setItem('k', value(2));
    store.stop();
    store.flush();
    store.setItem('k', value(3));
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(area.writes).toBe(0);
  });

  it('removing drops what was waiting', () => {
    area.setItem('k', JSON.stringify(value(1)));
    store.setItem('k', value(2));
    store.removeItem('k');
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(area.getItem('k')).toBeNull();
    expect(store.getItem('k')).toBeNull();
  });
});
