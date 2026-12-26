import type { Filament } from '../lib/color/mixing';
import { DEFAULT_PRINTER } from '../lib/export/bambuProject';
import { DEFAULT_AMS_PRESET, DEFAULT_BASE, DEFAULT_FILAMENTS, localizeSpools } from '../lib/filaments/defaults';
import { DEFAULT_MATERIAL } from '../lib/slicer';
import { baseOnGrid, lookOf, printGridOnNozzle, settingsInRange } from './defaults';
import { asFilament, isSavedRecipe, mergePersistedState, spoolData } from './persist';
import type { AppState, SavedRecipe } from './useAppStore';

export const PICTURES_MAX_CHARS = 20 * 1024 * 1024;

const SAVED_MAX = 100;

export interface BackupPicture {
  data: string;
  name?: string;
  fileWidth?: number;
  fileHeight?: number;
}

type Kept = Pick<
  AppState,
  | 'filaments'
  | 'missingFilaments'
  | 'amsSlots'
  | 'baseFilamentId'
  | 'baseThickness'
  | 'settings'
  | 'mode'
  | 'looks'
  | 'printer'
  | 'material'
  | 'savedRecipes'
>;

export interface Backup extends Kept {
  app: 'chromastack';
  v: 1;
  savedAt: number;
  cards?: unknown;
  pictures?: Record<string, BackupPicture>;
}

export interface BackupExtras {
  savedAt: number;
  cards?: unknown;
  pictures?: Record<string, BackupPicture>;
}

export function buildBackup(s: Kept, extras: BackupExtras): Backup {
  return {
    app: 'chromastack',
    v: 1,
    savedAt: extras.savedAt,
    filaments: s.filaments,
    missingFilaments: s.missingFilaments,
    amsSlots: s.amsSlots,
    baseFilamentId: s.baseFilamentId,
    baseThickness: s.baseThickness,
    settings: s.settings,
    mode: s.mode,
    looks: s.looks,
    printer: s.printer,
    material: s.material,
    savedRecipes: s.savedRecipes,
    ...(extras.cards ? { cards: extras.cards } : {}),
    ...(extras.pictures && Object.keys(extras.pictures).length > 0 ? { pictures: extras.pictures } : {}),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const px = (v: unknown) => (typeof v === 'number' && v > 0 ? Math.round(v) : 0);

function asPictures(v: unknown): Record<string, BackupPicture> {
  const out: Record<string, BackupPicture> = {};
  for (const [id, p] of Object.entries(isObject(v) ? v : {})) {
    if (!isObject(p) || typeof p.data !== 'string' || !p.data.startsWith('data:image/')) continue;
    const [w, h] = [px(p.fileWidth), px(p.fileHeight)];
    out[id] = {
      data: p.data,
      ...(typeof p.name === 'string' ? { name: p.name } : {}),
      ...(w && h ? { fileWidth: w, fileHeight: h } : {}),
    };
  }
  return out;
}

export function parseBackup(source: string): Backup | null {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    return null;
  }
  if (!isObject(data) || data.app !== 'chromastack' || !Array.isArray(data.filaments)) return null;
  const pictures = asPictures(data.pictures);
  return {
    ...(data as unknown as Backup),
    filaments: data.filaments.map(asFilament).filter((f): f is Filament => f !== null),
    missingFilaments: list(data.missingFilaments).filter((id): id is string => typeof id === 'string'),
    savedRecipes: list(data.savedRecipes).filter(isSavedRecipe),
    pictures: Object.keys(pictures).length > 0 ? pictures : undefined,
  };
}

export function untouched(
  s: Pick<AppState, 'filaments' | 'savedRecipes' | 'amsSlots' | 'baseFilamentId' | 'printer' | 'material'>,
): boolean {
  return (
    s.savedRecipes.length === 0 &&
    s.printer === DEFAULT_PRINTER &&
    s.material === DEFAULT_MATERIAL &&
    s.baseFilamentId === DEFAULT_BASE &&
    s.amsSlots.every((id, i) => id === DEFAULT_AMS_PRESET[i]) &&
    s.filaments.length === DEFAULT_FILAMENTS.length &&
    s.filaments.every((f) => {
      const shipped = DEFAULT_FILAMENTS.find((d) => d.id === f.id);
      return !!shipped && !!f.km && !f.calibratedAt && f.hex.toLowerCase() === shipped.hex;
    })
  );
}

const calibrated = (f: Filament) => (f.km && typeof f.calibratedAt === 'number' ? f.calibratedAt : 0);
const wins = (theirs: Filament, mine: Filament) => calibrated(theirs) > calibrated(mine);

export interface MergeReport {
  spools: number;
  calibrations: number;
  recipes: string[];
  leftOut: number;
  setup: boolean;
}

type Merged = Pick<AppState, 'filaments' | 'filamentMap' | 'missingFilaments' | 'savedRecipes'> &
  Partial<
    Pick<
      AppState,
      | 'amsSlots' | 'baseFilamentId' | 'baseThickness' | 'settings' | 'looks' | 'printer' | 'material' | 'manualLayers'
      | 'printPitch' | 'minRegionMm2' | 'meshLayerMm'
    >
  >;

export function mergeBackup(current: AppState, b: Backup): { patch: Merged; report: MergeReport } {
  const report: MergeReport = { spools: 0, calibrations: 0, recipes: [], leftOut: 0, setup: untouched(current) };

  const theirs = new Map(b.filaments.map((f) => [f.id, f]));
  const kept = current.filaments.map((mine) => {
    const other = theirs.get(mine.id);
    if (!other) return mine;
    if (wins(other, mine)) report.calibrations++;
    else if (!report.setup || (spoolData(other) === spoolData(mine) && other.name === mine.name)) return mine;
    return other;
  });
  const fresh = b.filaments.filter((f) => !current.filamentMap.has(f.id));
  report.spools = fresh.length;
  report.calibrations += fresh.filter((f) => calibrated(f) > 0).length;
  const filaments = localizeSpools([...kept, ...fresh], current.lang);

  const have = new Set(current.savedRecipes.map((r) => r.id));
  const incoming = b.savedRecipes.filter((r) => !have.has(r.id));
  const recipes = incoming.slice(0, Math.max(0, SAVED_MAX - have.size));
  report.recipes = recipes.map((r) => r.id);
  report.leftOut = incoming.length - recipes.length;
  const newestFirst = (x: SavedRecipe, y: SavedRecipe) => (y.createdAt ?? 0) - (x.createdAt ?? 0);

  const checked = mergePersistedState(
    {
      filaments,
      missingFilaments: [...new Set([...current.missingFilaments, ...b.missingFilaments])],
      savedRecipes: [...current.savedRecipes, ...recipes].sort(newestFirst),
      amsSlots: b.amsSlots,
      baseFilamentId: b.baseFilamentId,
      baseThickness: b.baseThickness,
      settings: b.settings,
      looks: b.looks,
      printer: b.printer,
      material: b.material,
      lang: current.lang,
    },
    current,
  );
  const patch: Merged = {
    filaments,
    filamentMap: new Map(filaments.map((f) => [f.id, f])),
    missingFilaments: checked.missingFilaments,
    savedRecipes: checked.savedRecipes,
  };
  if (!report.setup) return { patch, report };

  const looks: AppState['looks'] = { ...checked.looks };
  if (b.mode === 'swatch' || b.mode === 'image') looks[b.mode] = lookOf(checked.settings, checked.baseThickness);
  const open = current.mode === 'mesh' ? undefined : looks[current.mode];
  const { baseThickness, ...look } = open ?? lookOf(current.settings, current.baseThickness);
  const settings = settingsInRange({ ...checked.settings, ...look });
  return {
    patch: {
      ...patch,
      ...(current.settings.nozzle !== settings.nozzle && printGridOnNozzle(current, current.settings.nozzle, settings.nozzle)),
      amsSlots: checked.amsSlots,
      baseFilamentId: checked.baseFilamentId,
      baseThickness: baseOnGrid(baseThickness, settings),
      settings,
      looks,
      printer: checked.printer,
      material: checked.material,
      manualLayers: null,
    },
    report,
  };
}
