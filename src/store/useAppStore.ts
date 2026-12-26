import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { RGB } from '../lib/color/conversion';
import { hexToRgb, rgbToHex, rgbToLab } from '../lib/color/conversion';
import { deltaE2000 } from '../lib/color/deltaE';
import { composite, type Filament, type Layer, type PrintSettings } from '../lib/color/mixing';
import { swatchSettings, type RecipeResult, type SolveOptions } from '../lib/optimizer/solveRecipe';
import type {
  BatchSolveResult,
  PaletteBin,
  QuantizedImage,
  SourceImage,
} from '../lib/image/contract';
import { colorRows, putSwap, withSwaps, type ColorSwaps } from '../lib/image/colorSwaps';
import { NO_EDITS, type PictureEdits } from '../lib/image/edits';
import { clearPictures, keepPictures, savePicture } from '../lib/image/savedPictures';
import type { MeshData, MeshNotice, MeshPlan, MeshTexture, UnwrapMode } from '../lib/mesh/contract';
import { defaultHeightMm, maxHeightMm, minHeightMm } from '../lib/mesh/loadModel';
import {
  DEFAULT_AMS_PRESET,
  DEFAULT_BASE,
  DEFAULT_FILAMENTS,
  LIBRARY_REV,
  localizeSpools,
} from '../lib/filaments/defaults';
import { CARDS_KEY } from '../lib/calibration/cardsKey';
import { DEFAULT_PRINTER, findPrinter } from '../lib/export/bambuProject';
import { columnOnGrid } from '../lib/export/printPlan';
import { DEFAULT_MATERIAL, meshStep, type Material } from '../lib/slicer';
import {
  baseInRange,
  baseOnGrid,
  baseOnNozzle,
  clampOr,
  defaultGrid,
  DEFAULT_BASE_THICKNESS,
  DEFAULT_PALETTE_SIZE,
  DEFAULT_PRINT_LONG_SIDE,
  DEFAULT_SETTINGS,
  DEFAULT_TARGET,
  fitPrintSize,
  gridOnNozzle,
  LOOK_KEYS,
  lookOf,
  onNozzle,
  PALETTE_MAX,
  PITCH_MAX,
  PITCH_MIN,
  PRINT_SIZE_MAX,
  PRINT_SIZE_MIN,
  printGridOnNozzle,
  settingsInRange,
  SWATCH_DIAMETER_MAX,
  SWATCH_DIAMETER_MIN,
  TARGET_PRESETS,
  type PrintLook,
} from './defaults';
import { asOpenModel, asOpenPicture, mergePersistedState, migratePersistedState } from './persist';
import { lazyStorage } from './storage';

export { fitPrintSize, PRINT_SIZE_MAX, PRINT_SIZE_MIN } from './defaults';

export const STORE_KEY = 'chromastack/v1';
const STORE_VERSION = 4;

export interface OpenPicture {
  source: SourceImage;
  original: SourceImage;
  edits: PictureEdits;
}

export interface OpenModel {
  mesh: MeshData;
  image: (MeshTexture & { name: string }) | null;
}

export interface SavedRecipe {
  id: string;
  name: string;
  mode?: 'swatch' | 'image';
  amsSlots: (string | null)[];
  baseFilamentId: string | null;
  baseThickness: number;
  createdAt: number;

  targetHex: string;
  layers: Layer[];
  deltaE: number;

  settings?: PrintSettings;

  imageSnapshot?: {
    bins: { hex: string; weight: number }[];
    meanDeltaE: number;
    maxDeltaE: number;
    setup?: ImageSetup;
  };
}

export type ImageSetup = Pick<
  AppData,
  'paletteSize' | 'physicalWidth' | 'physicalHeight' | 'aspectLocked' | 'printPitch' | 'minRegionMm2'
> &
  Partial<Pick<AppData, 'colorSwaps'>>;

interface AppData {
  filaments: Filament[];
  filamentMap: Map<string, Filament>;
  // In the library but not owned
  missingFilaments: string[];
  amsSlots: (string | null)[];
  baseFilamentId: string | null;
  baseThickness: number;
  targetColor: RGB;
  targetHex: string;
  settings: PrintSettings;
  recipe: RecipeResult | null;
  recipeKey: string | null;
  manualLayers: Layer[] | null;
  solving: boolean;
  solveFailed: boolean;
  recentTargets: string[];
  feasibilityThreshold: number; // ΔE
  savedRecipes: SavedRecipe[];

  lang: 'zh' | 'en';
  theme: 'dark' | 'light';
  advancedMode: boolean;

  mode: 'swatch' | 'image' | 'mesh';
  // the open mode's look is in settings
  looks: { swatch?: PrintLook; image?: PrintLook };
  swatchDiameter: number;

  mesh: MeshData | null;
  meshColorKind: 'own' | 'solid' | 'image';
  meshSolidHex: string;
  meshImage: (MeshTexture & { name: string }) | null;
  meshMapping: UnwrapMode | 'uv';
  meshImageTurn: number;
  meshHeightMm: number;
  meshColors: number;
  meshLayerMm: number;
  meshPlan: MeshPlan | null;
  meshError: string | null;
  meshNotices: MeshNotice[];
  meshLoading: boolean;
  meshSolving: boolean;
  meshFailed: boolean;

  quantized: QuantizedImage | null;
  colorSwaps: ColorSwaps;
  paletteSize: number;
  batch: BatchSolveResult | null;
  batchSolving: boolean;
  batchFailed: boolean;
  printer: string;
  material: Material;
  physicalWidth: number;
  physicalHeight: number;
  userWidth: number | null;
  sourceImage: SourceImage | null;
  originalImage: SourceImage | null;
  pictureEdits: PictureEdits;
  imageStatus: 'idle' | 'decoding' | 'preparing' | 'error';
  imageError: string | null;
  printPitch: number;
  minRegionMm2: number;
  aspectLocked: boolean;
  persistNotice: PersistNotice[] | null;
  restored: { picture: boolean; model: boolean };
}

interface AppActions {
  setTargetHex: (hex: string) => void;
  setSlot: (i: number, filamentId: string | null) => void;
  setBaseFilament: (id: string | null) => void;
  setBaseThickness: (mm: number) => void;
  setSettings: (patch: Partial<PrintSettings>) => void;
  addFilament: (f: Filament) => void;
  updateFilament: (id: string, patch: Partial<Filament>) => void;
  removeFilament: (id: string) => void;
  setMissingFilaments: (ids: string[]) => void;
  applyRecipe: (r: RecipeResult) => void;
  setManualLayers: (layers: Layer[] | null) => void;
  pushRecentTarget: (hex: string) => void;
  setFeasibilityThreshold: (v: number) => void;
  resetAll: () => void;
  saveCurrentRecipe: (name: string) => void;
  loadRecipe: (id: string) => void;
  removeRecipe: (id: string) => void;
  renameRecipe: (id: string, name: string) => void;

  setMode: (mode: 'swatch' | 'image' | 'mesh') => void;
  setSwatchDiameter: (mm: number) => void;
  setMesh: (m: MeshData | null) => void;
  setMeshColorKind: (kind: 'own' | 'solid' | 'image') => void;
  setMeshSolidHex: (hex: string) => void;
  setMeshImage: (image: (MeshTexture & { name: string }) | null) => void;
  setMeshMapping: (mapping: UnwrapMode | 'uv') => void;
  setMeshImageTurn: (degrees: number) => void;
  setMeshHeightMm: (mm: number) => void;
  setMeshColors: (n: number) => void;
  setMeshLayerMm: (mm: number) => void;
  setMeshPlan: (plan: MeshPlan | null) => void;
  setMeshLoading: (loading: boolean, error?: string | null) => void;
  setMeshSolving: (b: boolean) => void;
  setQuantized: (q: QuantizedImage | null) => void;
  swapColor: (own: string, hex: string | null) => void;
  setPaletteSize: (n: number) => void;
  setBatchSolving: (b: boolean) => void;
  setBatch: (b: BatchSolveResult | null) => void;
  setPhysicalSize: (w: number, h: number) => void;
  resizePrint: (size: { width?: number; height?: number }) => void;
  setSourceImage: (
    img: SourceImage | null,
    from?: { original?: SourceImage; edits?: PictureEdits; keepSize?: boolean },
  ) => void;
  setImageStatus: (status: AppState['imageStatus'], error?: string | null) => void;
  setPrinter: (id: string) => void;
  setMaterial: (m: Material) => void;
  setNozzle: (mm: number) => void;
  setPrintPitch: (mm: number) => void;
  setMinRegionMm2: (mm2: number) => void;
  setAspectLocked: (v: boolean) => void;
  clearPersistNotice: () => void;
  restorePicture: (found: unknown) => void;
  restoreModel: (found: unknown) => void;
  setLang: (lang: 'zh' | 'en') => void;
  setTheme: (theme: 'dark' | 'light') => void;
  setAdvancedMode: (v: boolean) => void;
}

export type PersistNotice =
  | 'layerStep'
  | 'ams'
  | 'library'
  | 'libraryUpdate'
  | 'recipeGrid'
  | 'recipeSpool'
  | 'saveFailed'
  | 'pictureFailed';

function buildMap(arr: Filament[]): Map<string, Filament> {
  const m = new Map<string, Filament>();
  for (const f of arr) m.set(f.id, f);
  return m;
}

export type AppState = AppData & AppActions;

export function buildSolveOptions(s: AppState): SolveOptions | null {
  if (s.mode !== 'swatch') return null;
  const colors = [...new Set(s.amsSlots)].flatMap((id) => (id && s.filamentMap.get(id)) || []);
  if (colors.length === 0) return null;
  return {
    target: s.targetColor,
    colors,
    base: (s.baseFilamentId && s.filamentMap.get(s.baseFilamentId)) || null,
    baseThickness: s.baseThickness,
    settings: s.settings,
  };
}

export function readySwatchLayers(s: AppState): Layer[] | null {
  if (s.mode !== 'swatch') return null;
  if (s.manualLayers) return s.manualLayers;
  if (s.solveFailed || !s.recipe || !s.recipeKey) return null;
  return s.recipeKey === JSON.stringify(buildSolveOptions(s)) ? s.recipe.layers : null;
}

const SAVED_MAX = 100;

const pictureFailed = (e: unknown) => console.warn('saved pictures:', e);

function tidyPictures(saved: SavedRecipe[]) {
  keepPictures(saved.map((r) => r.id)).catch(pictureFailed);
}

function dropPrintedCards() {
  try {
    localStorage.removeItem(CARDS_KEY);
  } catch (e) {
    pictureFailed(e);
  }
}

function tell(notice: PersistNotice) {
  useAppStore.setState((s) => ({ persistNotice: [...(s.persistNotice ?? []), notice] }));
}

const sameLayers = (a: Layer[], b: Layer[]) =>
  a.length === b.length &&
  a.every((l, i) => l.filamentId === b[i].filamentId && Math.abs(l.thickness - b[i].thickness) < 1e-6);

const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

// none of these change a swatch's stack
const CAP_KEYS: (keyof PrintSettings)[] = ['addWhiteTop', 'whiteTopThickness', 'reliefMm'];

function browserLang(): 'zh' | 'en' {
  const langs = typeof navigator === 'undefined' ? [] : (navigator.languages ?? []);
  return langs.length === 0 || langs.some((l) => l.startsWith('zh')) ? 'zh' : 'en';
}

function modeChange(s: AppData, mode: AppData['mode']): Pick<AppData, 'mode' | 'looks' | 'settings' | 'baseThickness'> {
  const { settings, baseThickness } = s;
  if (mode === s.mode) return { mode, looks: s.looks, settings, baseThickness };
  const looks = s.mode === 'mesh' ? s.looks : { ...s.looks, [s.mode]: lookOf(settings, baseThickness) };
  if (mode === 'mesh') return { mode, looks, settings, baseThickness };
  const { baseThickness: mm, ...look } = looks[mode] ?? lookOf(DEFAULT_SETTINGS, baseThickness);
  const opened = settingsInRange({ ...settings, ...look });
  return { mode, looks, settings: opened, baseThickness: baseOnGrid(mm, opened) };
}

function initialState(lang = browserLang()): AppData {
  const filaments = localizeSpools(DEFAULT_FILAMENTS, lang);
  return {
    filaments,
    filamentMap: buildMap(filaments),
    missingFilaments: [],
    amsSlots: DEFAULT_AMS_PRESET.slice(),
    baseFilamentId: DEFAULT_BASE,
    baseThickness: DEFAULT_BASE_THICKNESS,
    targetColor: hexToRgb(DEFAULT_TARGET),
    targetHex: DEFAULT_TARGET,
    settings: DEFAULT_SETTINGS,
    recipe: null,
    recipeKey: null,
    manualLayers: null,
    solving: false,
    solveFailed: false,
    recentTargets: TARGET_PRESETS,
    feasibilityThreshold: 8,
    savedRecipes: [],
    lang,
    theme: 'dark',
    advancedMode: false,
    mode: 'image',
    looks: {},
    swatchDiameter: 40,
    quantized: null,
    colorSwaps: {},
    paletteSize: DEFAULT_PALETTE_SIZE,
    batch: null,
    batchSolving: false,
    batchFailed: false,
    printer: DEFAULT_PRINTER,
    material: DEFAULT_MATERIAL,
    physicalWidth: DEFAULT_PRINT_LONG_SIDE,
    physicalHeight: DEFAULT_PRINT_LONG_SIDE,
    userWidth: null,
    sourceImage: null,
    originalImage: null,
    pictureEdits: NO_EDITS,
    imageStatus: 'idle',
    imageError: null,
    ...defaultGrid(),
    aspectLocked: true,
    persistNotice: null,
    restored: { picture: true, model: true },
    mesh: null,
    meshColorKind: 'solid',
    meshSolidHex: '#61b780',
    meshImage: null,
    meshMapping: 'cylindrical',
    meshImageTurn: 0,
    meshNotices: [],
    meshHeightMm: 40,
    meshColors: 5,
    meshLayerMm: meshStep(),
    meshPlan: null,
    meshError: null,
    meshLoading: false,
    meshSolving: false,
    meshFailed: false,
  };
}

export const saves = lazyStorage(
  () => localStorage,
  () => tell('saveFailed'),
);

const canRestore = typeof indexedDB !== 'undefined';

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
  ...initialState(),
  restored: { picture: !canRestore, model: !canRestore },

  setTargetHex: (hex) => {
    set({ targetHex: hex, targetColor: hexToRgb(hex), manualLayers: null });
  },
  setSlot: (i, filamentId) => {
    const slots = get().amsSlots.slice();
    slots[i] = filamentId;
    set({ amsSlots: slots, manualLayers: null });
  },
  setBaseFilament: (id) => set({ baseFilamentId: id, manualLayers: null }),
  setBaseThickness: (mm) =>
    set((s) => ({
      baseThickness: baseInRange(mm, s.settings),
      manualLayers: s.mode === 'swatch' ? null : s.manualLayers,
    })),
  setSettings: (patch) =>
    set((s) => {
      const settings = settingsInRange({ ...s.settings, ...patch });
      const harmless = s.mode === 'swatch' ? CAP_KEYS : LOOK_KEYS;
      const keep = (Object.keys(settings) as (keyof PrintSettings)[]).every(
        (k) => harmless.includes(k) || sameValue(settings[k], s.settings[k]),
      );
      return {
        settings,
        baseThickness: baseOnGrid(s.baseThickness, settings),
        manualLayers: keep ? s.manualLayers : null,
      };
    }),
  addFilament: (f) => {
    const next = [...get().filaments, f];
    set({ filaments: next, filamentMap: buildMap(next) });
  },
  updateFilament: (id, patch) => {
    const next = get().filaments.map((f) => {
      if (f.id !== id) return f;
      const merged = { ...f, ...patch };
      if (patch.hex && !patch.color) merged.color = hexToRgb(patch.hex);
      if (patch.color && !patch.hex) merged.hex = rgbToHex(patch.color);
      // km was measured on the old colour
      if (!patch.km && merged.hex.toLowerCase() !== f.hex.toLowerCase()) {
        delete merged.km;
        delete merged.calibratedAt;
      }
      return merged;
    });
    set({ filaments: next, filamentMap: buildMap(next) });
  },
  removeFilament: (id) => {
    const next = get().filaments.filter((f) => f.id !== id);
    const slots = get().amsSlots.map((s) => (s === id ? null : s));
    set({
      filaments: next,
      filamentMap: buildMap(next),
      amsSlots: slots,
      baseFilamentId: get().baseFilamentId === id ? null : get().baseFilamentId,
      missingFilaments: get().missingFilaments.filter((x) => x !== id),
      manualLayers: get().manualLayers?.some((l) => l.filamentId === id) ? null : get().manualLayers,
    });
  },
  setMissingFilaments: (ids) => set({ missingFilaments: ids }),
  // a loaded recipe has to survive the auto-solve
  applyRecipe: (r) =>
    set((s) => ({
      recipe: r,
      recipeKey: JSON.stringify(buildSolveOptions(s)),
      solving: false,
      solveFailed: false,
      manualLayers: s.manualLayers && sameLayers(s.manualLayers, r.layers) ? null : s.manualLayers,
    })),
  setManualLayers: (layers) =>
    set((s) => ({ manualLayers: layers && s.recipe && sameLayers(layers, s.recipe.layers) ? null : layers })),
  pushRecentTarget: (hex) => {
    const recents = [hex, ...get().recentTargets.filter((h) => h !== hex)].slice(0, 12);
    set({ recentTargets: recents });
  },
  setFeasibilityThreshold: (v) => set({ feasibilityThreshold: v }),
  resetAll: () => {
    const { lang, theme, restored } = get();
    set({ ...initialState(lang), theme, restored });
    if (canRestore) clearPictures().catch(pictureFailed);
    dropPrintedCards();
  },
  saveCurrentRecipe: (name) => {
    const s = get();
    const base = {
      id: `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      amsSlots: s.amsSlots.slice(),
      baseFilamentId: s.baseFilamentId,
      baseThickness: s.baseThickness,
      settings: s.settings,
      createdAt: Date.now(),
    };
    const add = (entry: SavedRecipe) => {
      const savedRecipes = [entry, ...s.savedRecipes].slice(0, SAVED_MAX);
      set({ savedRecipes });
      if (savedRecipes.length === SAVED_MAX) tidyPictures(savedRecipes);
    };

    if (s.mode === 'image') {
      if (!s.batch || !s.quantized || s.batchSolving || s.batchFailed || !s.amsSlots.some(Boolean)) return;
      add({
        ...base,
        mode: 'image',
        targetHex: s.quantized.bins[0]?.hex ?? s.targetHex,
        layers: [],
        deltaE: s.batch.meanDeltaE,
        imageSnapshot: {
          bins: colorRows(s.quantized.bins).map((row) => ({
            hex: row[0].hex,
            weight: row.reduce((sum, b) => sum + b.weight, 0),
          })),
          meanDeltaE: s.batch.meanDeltaE,
          maxDeltaE: s.batch.maxDeltaE,
          setup: {
            paletteSize: s.paletteSize,
            physicalWidth: s.physicalWidth,
            physicalHeight: s.physicalHeight,
            aspectLocked: s.aspectLocked,
            printPitch: s.printPitch,
            minRegionMm2: s.minRegionMm2,
            colorSwaps: s.colorSwaps,
          },
        },
      });
      if (s.sourceImage) {
        savePicture(base.id, s.sourceImage).catch((e) => {
          pictureFailed(e);
          tell('pictureFailed');
        });
      }
      return;
    }

    const layers = readySwatchLayers(s);
    if (!layers || layers.length === 0) return;
    const under = (s.baseFilamentId && s.filamentMap.get(s.baseFilamentId)) || null;
    const shown = swatchSettings(under, s.baseThickness, s.settings);
    add({
      ...base,
      mode: 'swatch',
      targetHex: s.targetHex,
      layers: layers.map((l) => ({ ...l })),
      deltaE: deltaE2000(rgbToLab(composite(layers, s.filamentMap, shown)), rgbToLab(s.targetColor)),
    });
  },
  loadRecipe: (id) => {
    const s = get();
    const r = s.savedRecipes.find((x) => x.id === id);
    if (!r) return;
    const opened = modeChange(s, r.mode === 'image' ? 'image' : 'swatch');
    // the nozzle belongs to the printer, not to the recipe
    const saved = r.settings ?? opened.settings;
    const { nozzle } = s.settings;
    const settings = onNozzle(saved, nozzle);
    const baseThickness = baseInRange(r.baseThickness, settings);
    const known = (f: string | null) => (f && s.filamentMap.has(f) ? f : null);
    const baseFilamentId = known(r.baseFilamentId);
    const loaded = {
      looks: opened.looks,
      settings,
      amsSlots: s.amsSlots.map((_, i) => known(r.amsSlots[i] ?? null)),
      baseFilamentId,
      baseThickness,
    };
    if (r.mode === 'image') {
      const setup = r.imageSnapshot?.setup;
      const colorSwaps = setup?.colorSwaps ?? {};
      set({
        ...loaded,
        ...setup,
        ...(setup && gridOnNozzle(setup, saved.nozzle, nozzle)),
        colorSwaps,
        quantized: s.quantized && withSwaps(s.quantized, colorSwaps),
        userWidth: setup?.physicalWidth ?? s.userWidth,
        mode: 'image',
        manualLayers: null,
      });
      return;
    }
    const layers = r.layers.map((l, i) =>
      i === 0 && l.filamentId === r.baseFilamentId ? { ...l, thickness: baseThickness } : { ...l },
    );
    const stale: PersistNotice | null =
      layers.length === 0
        ? null
        : layers.some((l) => !s.filamentMap.has(l.filamentId))
          ? 'recipeSpool'
          : columnOnGrid(layers, { baseFilamentId, printFlipped: settings.printFlipped }, settings.layerStep, nozzle)
            ? null
            : 'recipeGrid';
    set({
      ...loaded,
      mode: 'swatch',
      targetHex: r.targetHex,
      targetColor: hexToRgb(r.targetHex),
      manualLayers: stale || layers.length === 0 ? null : layers,
      ...(stale ? { persistNotice: [...(s.persistNotice ?? []), stale] } : {}),
    });
  },
  removeRecipe: (id) => {
    const savedRecipes = get().savedRecipes.filter((r) => r.id !== id);
    set({ savedRecipes });
    tidyPictures(savedRecipes);
  },
  renameRecipe: (id, name) => {
    set({
      savedRecipes: get().savedRecipes.map((r) =>
        r.id === id ? { ...r, name: name.trim() || r.name } : r,
      ),
    });
  },
  setMode: (mode) => set((s) => modeChange(s, mode)),
  setSwatchDiameter: (mm) =>
    set((s) => ({
      swatchDiameter: clampOr(mm, SWATCH_DIAMETER_MIN, SWATCH_DIAMETER_MAX, s.swatchDiameter),
    })),
  setQuantized: (grid) =>
    set((s) => {
      const q = grid && withSwaps(grid, s.colorSwaps);
      return { quantized: q, batch: q && s.quantized && sameBins(s.quantized.bins, q.bins) ? s.batch : null };
    }),
  swapColor: (own, hex) =>
    set((s) => {
      const colorSwaps = putSwap(s.colorSwaps, own, hex);
      return { colorSwaps, quantized: s.quantized && withSwaps(s.quantized, colorSwaps) };
    }),
  setPaletteSize: (n) => set({ paletteSize: Math.max(2, Math.min(PALETTE_MAX, n)) }),
  setBatchSolving: (b) => set({ batchSolving: b }),
  setBatch: (b) => set({ batch: b, batchSolving: false, batchFailed: false }),
  setPhysicalSize: (w, h) => set({ physicalWidth: w, physicalHeight: h }),
  resizePrint: (size) => {
    const s = get();
    set({
      ...fitPrintSize(size, s.physicalWidth, s.physicalHeight, s.aspectLocked ? s.sourceImage : null),
      ...(size.width !== undefined && Number.isFinite(size.width)
        ? { userWidth: clampOr(size.width, PRINT_SIZE_MIN, PRINT_SIZE_MAX, s.physicalWidth) }
        : {}),
    });
  },
  setSourceImage: (img, { original, edits, keepSize = false } = {}) => {
    const s = get();
    // physicalWidth may be clamped by the last image
    const start =
      keepSize
        ? { width: s.physicalWidth }
        : s.userWidth !== null
        ? { width: s.userWidth }
        : img && img.height > img.width
          ? { height: DEFAULT_PRINT_LONG_SIDE }
          : { width: DEFAULT_PRINT_LONG_SIDE };
    set({
      sourceImage: img,
      originalImage: original ?? img,
      pictureEdits: edits ?? NO_EDITS,
      colorSwaps: original || keepSize ? s.colorSwaps : {},
      imageStatus: img ? 'preparing' : 'idle',
      imageError: null,
      quantized: null,
      batch: null,
      batchFailed: false,
      ...(img && (s.aspectLocked || !keepSize)
        ? { aspectLocked: true, ...fitPrintSize(start, s.physicalWidth, s.physicalHeight, img) }
        : {}),
    });
  },
  setImageStatus: (status, error = null) => set({ imageStatus: status, imageError: error }),
  setPrinter: (id) => set({ printer: id }),
  setMaterial: (material) => set({ material }),
  setNozzle: (nozzle) =>
    set((s) => {
      const was = s.settings.nozzle;
      const settings = onNozzle(s.settings, nozzle);
      if (settings === s.settings) return s;
      const looks = { ...s.looks };
      for (const mode of ['swatch', 'image'] as const) {
        const look = looks[mode];
        if (!look) continue;
        const { baseThickness: mm, ...rest } = look;
        looks[mode] = { ...look, baseThickness: baseOnNozzle(mm, { ...s.settings, ...rest }, { ...settings, ...rest }) };
      }
      return {
        settings,
        looks,
        baseThickness: baseOnNozzle(s.baseThickness, s.settings, settings),
        manualLayers: null,
        ...printGridOnNozzle(s, was, nozzle),
      };
    }),
  setPrintPitch: (mm) => set({ printPitch: Math.max(PITCH_MIN, Math.min(PITCH_MAX, mm)) }),
  setMinRegionMm2: (mm2) => set({ minRegionMm2: Math.max(0, Math.min(25, mm2)) }),
  setAspectLocked: (v) => {
    const s = get();
    set({
      aspectLocked: v,
      ...(v && s.sourceImage
        ? fitPrintSize({ width: s.physicalWidth }, s.physicalWidth, s.physicalHeight, s.sourceImage)
        : {}),
    });
  },
  clearPersistNotice: () => set({ persistNotice: null }),
  // two tabs can leave another picture's size in storage
  restorePicture: (found) =>
    set((s) => {
      const picture = s.sourceImage ? null : asOpenPicture(found);
      const { width, height } = picture?.source ?? { width: 1, height: 1 };
      const off = Math.abs((s.physicalHeight * width) / (s.physicalWidth * height) - 1) > 0.02;
      return {
        restored: { ...s.restored, picture: true },
        ...(picture
          ? {
              ...(off && s.aspectLocked
                ? fitPrintSize({ width: s.physicalWidth }, s.physicalWidth, s.physicalHeight, picture.source)
                : {}),
              sourceImage: picture.source,
              originalImage: picture.original,
              pictureEdits: picture.edits,
              imageError: null,
              quantized: null,
              batch: null,
              batchFailed: false,
            }
          : {}),
      };
    }),
  restoreModel: (found) =>
    set((s) => {
      const model = s.mesh ? null : asOpenModel(found);
      const mesh = model?.mesh ?? s.mesh;
      const meshImage = model ? model.image : s.meshImage;
      const lost =
        (s.meshColorKind === 'own' && !mesh?.texture) || (s.meshColorKind === 'image' && !meshImage);
      return {
        restored: { ...s.restored, model: true },
        ...(model ? { mesh, meshImage, meshPlan: null } : {}),
        meshColorKind: lost ? 'solid' : s.meshColorKind,
        meshMapping: s.meshMapping === 'uv' && !mesh?.uv ? 'cylindrical' : s.meshMapping,
        meshHeightMm: mesh
          ? Math.min(maxHeightMm(mesh, findPrinter(s.printer)), Math.max(minHeightMm(mesh, s.meshHeightMm), s.meshHeightMm))
          : s.meshHeightMm,
      };
    }),
  setMesh: (m) => {
    if (!m) {
      set({ mesh: null, meshPlan: null, meshFailed: false });
      return;
    }
    const s = get();
    const same = s.mesh?.source === m.source;
    const kind = m.texture ? 'own' : s.meshColorKind === 'own' ? 'solid' : s.meshColorKind;
    const mm = same
      ? Math.round(((s.meshHeightMm * m.size[2]) / (s.mesh?.size[2] ?? m.size[2])) * 10) / 10
      : defaultHeightMm(m);
    set({
      mesh: m,
      meshPlan: null,
      meshFailed: false,
      meshColorKind: same ? s.meshColorKind : kind,
      meshMapping: !m.uv && s.meshMapping === 'uv' ? 'cylindrical' : s.meshMapping,
      meshHeightMm: Math.min(maxHeightMm(m, findPrinter(s.printer)), Math.max(minHeightMm(m, mm), mm)),
    });
  },
  setMeshColorKind: (kind) => set({ meshColorKind: kind }),
  setMeshSolidHex: (hex) => set({ meshSolidHex: hex }),
  setMeshImage: (image) => set({ meshImage: image, meshImageTurn: 0, meshColorKind: image ? 'image' : 'solid' }),
  setMeshMapping: (mapping) => set({ meshMapping: mapping }),
  setMeshImageTurn: (degrees) => set({ meshImageTurn: ((Math.round(degrees) % 360) + 360) % 360 }),
  setMeshHeightMm: (mm) => {
    const { mesh, printer } = get();
    if (!mesh || !Number.isFinite(mm)) return;
    const max = maxHeightMm(mesh, findPrinter(printer));
    const rounded = Math.round(mm * 10) / 10;
    set({ meshHeightMm: Math.min(max, Math.max(minHeightMm(mesh, get().meshHeightMm), rounded)) });
  },
  setMeshColors: (n) => set({ meshColors: Math.max(1, Math.min(8, Math.round(n))) }),
  setMeshLayerMm: (mm) => set({ meshLayerMm: mm }),
  setMeshPlan: (plan) => set({ meshPlan: plan, meshSolving: false, meshFailed: false }),
  setMeshLoading: (loading, error = null) => set({ meshLoading: loading, meshError: error }),
  setMeshSolving: (b) => set({ meshSolving: b }),
  setLang: (lang) => {
    const filaments = localizeSpools(get().filaments, lang);
    set({ lang, filaments, filamentMap: buildMap(filaments) });
  },
  setTheme: (theme) => set({ theme }),
  setAdvancedMode: (v) => set({ advancedMode: v }),
    }),
    {
      name: STORE_KEY,
      storage: saves,
      partialize: (s) => ({
        libraryRev: LIBRARY_REV,
        filaments: s.filaments,
        missingFilaments: s.missingFilaments,
        amsSlots: s.amsSlots,
        baseFilamentId: s.baseFilamentId,
        baseThickness: s.baseThickness,
        targetHex: s.targetHex,
        settings: s.settings,
        recentTargets: s.recentTargets,
        feasibilityThreshold: s.feasibilityThreshold,
        savedRecipes: s.savedRecipes,
        mode: s.mode,
        paletteSize: s.paletteSize,
        colorSwaps: s.colorSwaps,
        printer: s.printer,
        material: s.material,
        physicalWidth: s.physicalWidth,
        physicalHeight: s.physicalHeight,
        userWidth: s.userWidth,
        printPitch: s.printPitch,
        minRegionMm2: s.minRegionMm2,
        aspectLocked: s.aspectLocked,
        looks: s.looks,
        swatchDiameter: s.swatchDiameter,
        meshLayerMm: s.meshLayerMm,
        meshColorKind: s.meshColorKind,
        meshSolidHex: s.meshSolidHex,
        meshMapping: s.meshMapping,
        meshImageTurn: s.meshImageTurn,
        meshHeightMm: s.meshHeightMm,
        meshColors: s.meshColors,
        lang: s.lang,
        theme: s.theme,
        advancedMode: s.advancedMode,
      }),
      version: STORE_VERSION,
      migrate: migratePersistedState,
      merge: mergePersistedState,
    },
  ),
);

const SHARED = ['filaments', 'missingFilaments', 'savedRecipes', 'printer', 'material', 'lang', 'theme'] as const;

export function adoptSaved(raw: string): void {
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    return;
  }
  if (typeof saved !== 'object' || saved === null) return;
  const { state, version } = saved as { state?: unknown; version?: unknown };
  if (typeof version !== 'number' || version < STORE_VERSION) return;
  if (version > STORE_VERSION) {
    // a newer build in another tab, leave its state alone
    saves.stop();
    return;
  }
  const mine = useAppStore.getState();
  const theirs = mergePersistedState(state, mine);
  const patch: Partial<AppState> = {};
  const take = <K extends keyof AppState>(k: K) => {
    if (!sameValue(mine[k], theirs[k])) patch[k] = theirs[k];
  };
  for (const k of SHARED) take(k);
  if (Object.keys(patch).length === 0) return;
  if (patch.filaments) {
    const known = (id: string | null) => (id && theirs.filamentMap.has(id) ? id : null);
    patch.filamentMap = theirs.filamentMap;
    if (mine.amsSlots.some((id) => id !== known(id))) patch.amsSlots = mine.amsSlots.map(known);
    if (mine.baseFilamentId !== known(mine.baseFilamentId)) patch.baseFilamentId = null;
    if (mine.manualLayers?.some((l) => !known(l.filamentId))) patch.manualLayers = null;
  }
  // an unsaved change here goes out with the merged state
  if (saves.waiting()) useAppStore.setState(patch);
  else saves.quietly(() => useAppStore.setState(patch));
}

export async function forgetEverything(): Promise<void> {
  saves.stop();
  useAppStore.persist.clearStorage();
  dropPrintedCards();
  const giveUp = new Promise<void>((done) => setTimeout(done, 1500));
  await Promise.race([clearPictures().catch(pictureFailed), giveUp]);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', saves.flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saves.flush();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === STORE_KEY && e.newValue) adoptSaved(e.newValue);
  });
}

function sameBins(a: PaletteBin[], b: PaletteBin[]): boolean {
  return a.length === b.length && a.every((x, i) => x.id === b[i].id && x.hex === b[i].hex && x.host === b[i].host);
}
