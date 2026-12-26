// missing in Node 24, undefined in 26
const kept = new Map<string, string>();
const storage: Storage = {
  getItem: (key) => kept.get(key) ?? null,
  setItem: (key, value) => void kept.set(key, String(value)),
  removeItem: (key) => void kept.delete(key),
  clear: () => kept.clear(),
  key: (i) => [...kept.keys()][i] ?? null,
  get length() {
    return kept.size;
  },
};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
