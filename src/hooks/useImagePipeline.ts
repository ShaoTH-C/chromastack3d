import { useEffect } from 'react';
import { useAppStore, type AppState } from '../store/useAppStore';
import type { QuantizedImage, SourceImage } from '../lib/image/contract';
import { isChunkLoadError } from '../lib/chunkError';
import { clipboardImageFile, isTextEntry, readClipboardImage } from '../lib/image/clipboard';
import { readPicture } from '../lib/image/savedPictures';
import type { GridMessage, GridRequest } from '../workers/image.worker';
import { dialogOpen } from './useDialogFocus';

let loadSeq = 0;

function fail(e: unknown, key: string) {
  console.warn('image pipeline failed:', e);
  useAppStore.getState().setImageStatus('error', isChunkLoadError(e) ? 'upload.error.network' : key);
}

export async function loadImage(blob: Blob, name?: string): Promise<void> {
  const seq = ++loadSeq;
  useAppStore.getState().setImageStatus('decoding');
  try {
    const { decodeImage, peakAlpha } = await import('../lib/image/decode');
    const img = await decodeImage(blob, name);
    if (seq !== loadSeq) return;
    const { setImageStatus, setSourceImage } = useAppStore.getState();
    // cells under 50% opacity don't print
    const peak = peakAlpha(img.rgba);
    if (peak === 0) setImageStatus('error', 'upload.error.empty');
    else if (peak < 128) setImageStatus('error', 'upload.error.faint');
    else setSourceImage(img);
  } catch (e) {
    if (seq === loadSeq) fail(e, 'upload.error.decode');
  }
}

export async function loadSampleImage(url: string, name: string): Promise<void> {
  const seq = ++loadSeq;
  useAppStore.getState().setImageStatus('decoding');
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} for ${url}`);
    const file = await res.blob();
    if (seq === loadSeq) await loadImage(file, name);
  } catch (e) {
    if (seq === loadSeq) fail(e, 'upload.error.network');
  }
}

export function removeImage(): () => void {
  loadSeq++;
  const { sourceImage, originalImage, pictureEdits, colorSwaps, setSourceImage } = useAppStore.getState();
  setSourceImage(null);
  return () => {
    loadSeq++;
    setSourceImage(sourceImage, { original: originalImage ?? undefined, edits: pictureEdits, keepSize: true });
    useAppStore.setState({ colorSwaps });
  };
}

export async function openSavedImage(id: string): Promise<boolean> {
  const seq = ++loadSeq;
  useAppStore.getState().loadRecipe(id);
  const img = await readPicture(id).catch(() => null);
  if (seq !== loadSeq) return img !== null;
  const s = useAppStore.getState();
  if (img) s.setSourceImage(img, { keepSize: true });
  else {
    // the recipe brought the size of another picture
    if (s.sourceImage && s.aspectLocked) s.resizePrint({ width: s.physicalWidth });
    if (s.imageStatus === 'decoding') s.setImageStatus('idle');
    syncGrid();
  }
  return img !== null;
}

interface Run {
  id: number;
  out: string | null;
  queued: boolean;
  sent: SourceImage | null;
  made: { source: SourceImage; key: string; cells: Uint16Array } | null;
}

const run: Run = { id: 0, out: null, queued: false, sent: null, made: null };
let worker: Worker | null = null;

const gridKey = (s: AppState) =>
  [s.paletteSize, s.physicalWidth, s.physicalHeight, s.printPitch, s.minRegionMm2].join();

export function syncGrid(): void {
  const s = useAppStore.getState();
  const source = s.sourceImage;
  if (!source) {
    run.id++;
    run.out = null;
    run.queued = false;
    run.made = null;
    return;
  }
  const key = gridKey(s);
  if (run.made?.source === source && run.made.key === key && run.made.cells === s.quantized?.pixelToBin) {
    if (s.imageStatus === 'preparing') s.setImageStatus('idle');
    return;
  }
  if (s.imageStatus !== 'decoding') s.setImageStatus('preparing');
  if (run.out !== null) {
    run.queued = true;
    return;
  }
  const w = worker ?? spawn();
  run.id++;
  run.out = key;
  w.postMessage({
    id: run.id,
    ...(run.sent === source ? {} : { source }),
    paletteSize: s.paletteSize,
    grid: {
      physicalWidth: s.physicalWidth,
      physicalHeight: s.physicalHeight,
      pitch: s.printPitch,
      minRegionMm2: s.minRegionMm2,
    },
  } satisfies GridRequest);
  run.sent = source;
}

export function stopGrid(): void {
  worker?.terminate();
  worker = null;
  run.id++;
  run.out = null;
  run.queued = false;
  run.sent = null;
  run.made = null;
}

function spawn(): Worker {
  const w = new Worker(new URL('../workers/image.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<GridMessage>) => {
    const msg = e.data;
    if (msg.id !== run.id || run.out === null) return;
    if (msg.type === 'error') return gridFailed(msg.message);
    const key = run.out;
    const again = run.queued;
    run.out = null;
    run.queued = false;
    const s = useAppStore.getState();
    const fresh = s.sourceImage !== null && s.sourceImage === run.sent && gridKey(s) === key;
    if (fresh) take(s, key, msg.grid);
    if (!fresh || again) syncGrid();
  };
  w.onerror = (e) => {
    w.terminate();
    if (worker === w) worker = null;
    gridFailed(e.message);
  };
  w.onmessageerror = () => gridFailed();
  worker = w;
  return w;
}

function take(s: AppState, key: string, grid: QuantizedImage) {
  const empty = grid.bins.length === 0;
  run.made = empty ? null : { source: s.sourceImage!, key, cells: grid.pixelToBin };
  s.setQuantized(empty ? null : grid);
  if (s.imageStatus === 'decoding') return;
  if (empty) s.setImageStatus('error', 'upload.error.tooSmall');
  else if (s.imageStatus === 'preparing') s.setImageStatus('idle');
}

function gridFailed(detail?: string) {
  const again = run.queued;
  run.out = null;
  run.queued = false;
  run.sent = null;
  if (again) return syncGrid();
  console.warn('image pipeline failed:', detail);
  useAppStore.getState().setImageStatus('error', detail ? 'upload.error.prepare' : 'upload.error.network');
}

export function useImagePipeline(): void {
  const mode = useAppStore((s) => s.mode);
  const source = useAppStore((s) => s.sourceImage);
  const paletteSize = useAppStore((s) => s.paletteSize);
  const physicalWidth = useAppStore((s) => s.physicalWidth);
  const physicalHeight = useAppStore((s) => s.physicalHeight);
  const printPitch = useAppStore((s) => s.printPitch);
  const minRegionMm2 = useAppStore((s) => s.minRegionMm2);

  useEffect(() => stopGrid, []);

  useEffect(syncGrid, [source, paletteSize, physicalWidth, physicalHeight, printPitch, minRegionMm2]);

  useEffect(() => {
    if (mode !== 'image') return;
    let pasted = false;
    const onPaste = (e: ClipboardEvent) => {
      if (isTextEntry(e.target) || dialogOpen()) return;
      pasted = true;
      const file = clipboardImageFile(e.clipboardData);
      if (!file) return;
      e.preventDefault();
      void loadImage(file, file.name || undefined);
    };
    // some browsers skip the paste event when nothing is focused
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'v') return;
      if (isTextEntry(e.target) || dialogOpen()) return;
      pasted = false;
      setTimeout(() => {
        if (pasted) return;
        void readClipboardImage().then((blob) => blob && loadImage(blob));
      }, 100);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKey);
    };
  }, [mode]);
}
