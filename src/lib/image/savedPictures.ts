import type { SourceImage } from './contract';
import type { PackedPicture } from './pictureCodec';

const STORE = 'pictures';
const OPEN = 'open/';

export type OpenPart = 'picture' | 'model';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('chromastack', 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = ask(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const codec = () => import('./pictureCodec');

export async function savePicture(id: string, img: SourceImage): Promise<void> {
  const packed = (await codec()).packPicture(img);
  await run('readwrite', (s) => s.put(packed, id));
}

export async function readPicture(id: string): Promise<SourceImage | null> {
  const kept = await run<PackedPicture | SourceImage | undefined>('readonly', (s) => s.get(id));
  if (!kept) return null;
  // older saves hold the raw pixels
  return 'png' in kept ? (await codec()).unpackPicture(kept) : kept;
}

export async function keepPictures(ids: string[]): Promise<void> {
  const stored = await run('readonly', (s) => s.getAllKeys());
  for (const key of stored) {
    const id = String(key);
    if (!id.startsWith(OPEN) && !ids.includes(id)) await run('readwrite', (s) => s.delete(key));
  }
}

export async function clearPictures(): Promise<void> {
  await run('readwrite', (s) => s.clear());
}

export const openWork = {
  list: async (): Promise<OpenPart[]> => {
    const keys = (await run('readonly', (s) => s.getAllKeys())).map(String);
    return (['picture', 'model'] as const).filter((part) => keys.includes(OPEN + part));
  },
  save: async (part: OpenPart, value: unknown): Promise<void> => {
    await run('readwrite', (s) => s.put(value, OPEN + part));
  },
  read: (part: OpenPart): Promise<unknown> => run<unknown>('readonly', (s) => s.get(OPEN + part)),
  drop: async (part: OpenPart): Promise<void> => {
    await run('readwrite', (s) => s.delete(OPEN + part));
  },
};
