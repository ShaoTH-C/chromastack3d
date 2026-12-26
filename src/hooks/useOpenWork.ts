import { useEffect } from 'react';
import { openWork, type OpenPart } from '../lib/image/savedPictures';
import { useAppStore, type AppState } from '../store/useAppStore';

const WRITE_DELAY_MS = 300;
const READ_LIMIT_MS = 5000;
const PARTS: OpenPart[] = ['picture', 'model'];

const refs: Record<OpenPart, (s: AppState) => unknown[]> = {
  picture: (s) => [s.sourceImage, s.originalImage, s.pictureEdits],
  model: (s) => [s.mesh, s.meshImage],
};

function openValue(part: OpenPart, s: AppState): object | null {
  if (part === 'model') return s.mesh && { mesh: s.mesh, image: s.meshImage };
  return s.sourceImage && { source: s.sourceImage, original: s.originalImage ?? s.sourceImage, edits: s.pictureEdits };
}

interface Slot {
  state: 'idle' | 'reading' | 'ready';
  seen: unknown[];
  timer?: ReturnType<typeof setTimeout>;
}

const slots: Record<OpenPart, Slot> = {
  picture: { state: 'idle', seen: [] },
  model: { state: 'idle', seen: [] },
};
let listed: Promise<OpenPart[]> | null = null;

const failed = (e: unknown) => console.warn('open work:', e);

function within<T>(reading: Promise<T>, fallback: T): Promise<T> {
  const late = new Promise<T>((done) => setTimeout(() => done(fallback), READ_LIMIT_MS));
  const read = reading.catch((e) => {
    failed(e);
    return fallback;
  });
  return Promise.race([read, late]);
}

function write(part: OpenPart) {
  slots[part].timer = undefined;
  const value = openValue(part, useAppStore.getState());
  (value ? openWork.save(part, value) : openWork.drop(part)).catch(failed);
}

function sync(s: AppState) {
  for (const part of PARTS) {
    const slot = slots[part];
    if (slot.state !== 'ready') continue;
    const now = refs[part](s);
    if (now.length === slot.seen.length && now.every((v, i) => v === slot.seen[i])) continue;
    slot.seen = now;
    clearTimeout(slot.timer);
    slot.timer = setTimeout(() => write(part), WRITE_DELAY_MS);
  }
}

function flush() {
  for (const part of PARTS) {
    if (slots[part].timer === undefined) continue;
    clearTimeout(slots[part].timer);
    write(part);
  }
}

function holds(part: OpenPart, s: AppState, found: unknown): boolean {
  if (typeof found !== 'object' || found === null) return false;
  const kept = found as { source?: unknown; mesh?: unknown };
  return part === 'picture'
    ? s.sourceImage !== null && s.sourceImage === kept.source
    : s.mesh !== null && s.mesh === kept.mesh;
}

async function open(part: OpenPart) {
  const slot = slots[part];
  slot.state = 'reading';
  // undefined = unreadable, don't overwrite what is kept
  listed ??= within(openWork.list(), PARTS);
  const found = (await listed).includes(part) ? await within(openWork.read(part), undefined) : null;
  const store = useAppStore.getState();
  if (part === 'picture') store.restorePicture(found);
  else store.restoreModel(found);
  const s = useAppStore.getState();
  const unread = found === undefined && openValue(part, s) === null;
  // whatever was opened while reading still has to be saved
  slot.seen = unread || holds(part, s, found) ? refs[part](s) : [];
  slot.state = 'ready';
  sync(s);
}

function follow(s: AppState) {
  const part = s.mode === 'image' ? 'picture' : s.mode === 'mesh' ? 'model' : null;
  if (part && slots[part].state === 'idle') void open(part);
  sync(s);
}

async function settleEmpty() {
  listed ??= within(openWork.list(), PARTS);
  const kept = await listed;
  for (const part of PARTS) {
    if (!kept.includes(part) && slots[part].state === 'idle') void open(part);
  }
}

export function useOpenWork(): void {
  useEffect(() => {
    follow(useAppStore.getState());
    void settleEmpty();
    const onHide = () => document.hidden && flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    const stop = useAppStore.subscribe(follow);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
    };
  }, []);
}
