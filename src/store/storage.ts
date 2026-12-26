import type { PersistStorage, StorageValue } from 'zustand/middleware';

export const SAVE_DELAY_MS = 250;

export interface LazyStorage extends PersistStorage<unknown> {
  getItem: (name: string) => StorageValue<unknown> | null;
  flush: () => void;
  waiting: () => boolean;
  quietly: (fn: () => void) => void;
  stop: () => void;
}

export function lazyStorage(area: () => Storage, onRefused: () => void): LazyStorage {
  let queued: { name: string; value: StorageValue<unknown> } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let muted = false;
  let stopped = false;
  let refused = false;

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const next = queued;
    queued = null;
    if (!next || stopped) return;
    try {
      area().setItem(next.name, JSON.stringify(next.value));
      refused = false;
    } catch {
      // full, blocked or private mode
      const first = !refused;
      refused = true;
      if (first) onRefused();
    }
  };

  return {
    getItem: (name) => {
      if (queued?.name === name) return queued.value;
      try {
        const raw = area().getItem(name);
        return raw === null ? null : (JSON.parse(raw) as StorageValue<unknown>);
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      if (muted || stopped) return;
      queued = { name, value };
      timer ??= setTimeout(flush, SAVE_DELAY_MS);
    },
    removeItem: (name) => {
      queued = null;
      try {
        area().removeItem(name);
      } catch {
        // nothing to remove then
      }
    },
    flush,
    waiting: () => queued !== null,
    quietly: (fn) => {
      const before = muted;
      muted = true;
      try {
        fn();
      } finally {
        muted = before;
      }
    },
    stop: () => {
      stopped = true;
      queued = null;
    },
  };
}
