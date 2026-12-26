import { toast } from '../Layout/Toast';
import { canSave, downloadBytes } from '../Export/exportActions';
import { fill } from '../Export/planView';
import { touchScreen } from '../../hooks/useDialogFocus';
import { translate } from '../../i18n';
import {
  buildBackup,
  mergeBackup,
  parseBackup,
  PICTURES_MAX_CHARS,
  type Backup,
  type BackupPicture,
} from '../../store/backup';
import { addPrintedCards, printedCards } from '../../lib/calibration/session';
import { addSpools, parseSpoolList } from '../../lib/filaments/importList';
import type { SourceImage } from '../../lib/image/contract';
import { readPicture, savePicture } from '../../lib/image/savedPictures';
import { useAppStore } from '../../store/useAppStore';

const say = (key: string, vars: Record<string, string | number> = {}) =>
  fill(translate(useAppStore.getState().lang, key), vars);

function toPng(img: SourceImage): string {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.width, img.height), 0, 0);
  return canvas.toDataURL('image/png');
}

async function fromPng(p: BackupPicture): Promise<SourceImage> {
  const img = new Image();
  img.src = p.data;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no 2d canvas');
  ctx.drawImage(img, 0, 0);
  return {
    rgba: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
    width: canvas.width,
    height: canvas.height,
    ...(p.name ? { name: p.name } : {}),
    ...(p.fileWidth && p.fileHeight ? { fileWidth: p.fileWidth, fileHeight: p.fileHeight } : {}),
  };
}

async function collectPictures(ids: string[]): Promise<{ pictures: Record<string, BackupPicture>; leftOut: number }> {
  const pictures: Record<string, BackupPicture> = {};
  let chars = 0;
  let leftOut = 0;
  for (const id of ids) {
    const img = await readPicture(id).catch(() => null);
    if (!img) continue;
    const data = chars < PICTURES_MAX_CHARS ? toPng(img) : '';
    if (!data || chars + data.length > PICTURES_MAX_CHARS) {
      leftOut++;
      continue;
    }
    chars += data.length;
    pictures[id] = {
      data,
      ...(img.name ? { name: img.name } : {}),
      ...(img.fileWidth && img.fileHeight ? { fileWidth: img.fileWidth, fileHeight: img.fileHeight } : {}),
    };
  }
  return { pictures, leftOut };
}

async function hand(file: File): Promise<void> {
  if (touchScreen() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
    }
  }
  downloadBytes(new Uint8Array(await file.arrayBuffer()), file.name, file.type);
}

export async function exportBackup(): Promise<void> {
  if (!canSave(say)) return;
  const s = useAppStore.getState();
  const now = new Date();
  const { pictures, leftOut } = await collectPictures(
    s.savedRecipes.filter((r) => r.mode === 'image').map((r) => r.id),
  );
  const backup = buildBackup(s, { savedAt: now.getTime(), cards: printedCards(), pictures });
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  await hand(new File([JSON.stringify(backup)], `chromastack3d-backup-${day}.json`, { type: 'application/json' }));
  if (leftOut > 0) toast(say('library.export.partial', { n: leftOut }), { variant: 'warn', duration: 6000 });
}

const counted = (parts: Record<string, number>) =>
  Object.entries(parts).flatMap(([key, n]) => (n > 0 ? say(key, { n }) : []));

async function takeBackup(b: Backup): Promise<void> {
  const { patch, report } = mergeBackup(useAppStore.getState(), b);
  useAppStore.setState(patch);
  addPrintedCards(b.cards);
  let lost = 0;
  for (const id of report.recipes) {
    const p = b.pictures?.[id];
    if (!p) continue;
    await fromPng(p)
      .then((img) => savePicture(id, img))
      .catch(() => lost++);
  }
  const what = counted({
    'library.import.spools': report.spools,
    'library.import.calibrations': report.calibrations,
    'library.import.recipes': report.recipes.length,
  });
  if (report.setup) what.push(say('library.import.setup'));
  if (what.length > 0) {
    toast([say('library.import.done'), ...what].join(' · '), { variant: 'success', duration: 5000 });
  } else if (report.leftOut === 0) {
    toast(say('library.import.same'));
  }
  if (report.leftOut > 0) toast(say('library.import.left', { n: report.leftOut }), { variant: 'warn', duration: 6000 });
  if (lost > 0) toast(say('library.import.pictures', { n: lost }), { variant: 'warn', duration: 6000 });
}

export async function importFile(file: File): Promise<void> {
  const text = await file.text().catch(() => '');
  const backup = parseBackup(text);
  if (backup) return takeBackup(backup);
  const s = useAppStore.getState();
  const list = parseSpoolList(text, s.lang);
  if (!list) {
    toast(say('library.import.bad'), { variant: 'error', duration: 6000 });
    return;
  }
  const { filaments, added } = addSpools(s.filaments, list.spools);
  if (added.length > 0) useAppStore.setState({ filaments, filamentMap: new Map(filaments.map((f) => [f.id, f])) });
  const what = counted({
    'library.import.added': added.length,
    'library.import.skipped': list.skipped + list.spools.length - added.length,
  });
  toast(what.join(' · '), { variant: added.length > 0 ? 'success' : 'info', duration: 5000 });
}
