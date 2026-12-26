import { create } from 'zustand';
import { toast } from '../Layout/Toast';
import { useT } from '../../i18n';
import type { BatchBinRecipe, HeightMap } from '../../lib/image/contract';
import { useAppStore } from '../../store/useAppStore';
import { fill } from './planView';

export type ExportKind = '3mf' | 'stl' | 'pdf';

type Mode = ReturnType<typeof useAppStore.getState>['mode'];

interface Running {
  kind: ExportKind;
  progress: number | null;
}

export interface ExportRunner {
  busy: ExportKind | null;
  progress: number | null;
  run: (kind: ExportKind, job: (onProgress: (fraction: number) => void) => Promise<void>) => Promise<void>;
}

export const THREE_MF_TYPE = 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml';

const KIND_LABEL: Record<ExportKind, string> = { '3mf': '3MF', stl: 'STL', pdf: 'PDF' };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const useRunning = create<Partial<Record<Mode, Running>>>(() => ({}));

export function useExportRunner(): ExportRunner {
  const t = useT();
  const mode = useAppStore((s) => s.mode);
  const running = useRunning((s) => s[mode]);
  const run: ExportRunner['run'] = async (kind, job) => {
    if (useRunning.getState()[mode] || !canSave(t)) return;
    const set = (r?: Running) => useRunning.setState({ [mode]: r });
    set({ kind, progress: null });
    try {
      // let the spinner paint
      await new Promise((r) => setTimeout(r, 0));
      await job((progress) => set({ kind, progress }));
    } catch (e) {
      console.error(e);
      const msg = errorText(e) || t('error.chunk.body');
      toast(fill(t('export.failed'), { kind: KIND_LABEL[kind], msg }), { variant: 'error' });
    } finally {
      set();
    }
  };
  return { busy: running?.kind ?? null, progress: running?.progress ?? null, run };
}

// WeChat's browser silently drops downloads
export function canSave(t: (key: string) => string): boolean {
  if (!/MicroMessenger/i.test(navigator.userAgent)) return true;
  toast(t('export.wechat'), { variant: 'warn', duration: 10000 });
  return false;
}

export function downloadBytes(bytes: Uint8Array, name: string, type: string): void {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  // iOS asks before it saves
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function thumbnailOrWarn(
  hm: HeightMap,
  recipes: Map<string, BatchBinRecipe>,
  size: number,
  t: (key: string) => string,
): Promise<Uint8Array | undefined> {
  const { renderThumbnail } = await import('../../lib/export/thumbnail');
  try {
    return await renderThumbnail(hm, recipes, size);
  } catch (e) {
    console.warn('thumbnail:', e);
    toast(t('export.thumbFailed'), { variant: 'warn' });
    return undefined;
  }
}
