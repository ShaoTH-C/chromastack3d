import { hexToRgb, rgbToHex, type RGB } from '../lib/color/conversion';
import type { Filament, Layer, PrintSettings } from '../lib/color/mixing';
import { OTHER_PRINTER, PRINTERS } from '../lib/export/bambuProject';
import {
  DEFAULT_AMS_PRESET,
  DEFAULT_BASE,
  DEFAULT_FILAMENTS,
  LEGACY_AMS_PRESET,
  LIBRARY_REV,
  localizeSpools,
  RETIRED_FILAMENTS,
} from '../lib/filaments/defaults';
import type { ColorSwaps } from '../lib/image/colorSwaps';
import type { SourceImage } from '../lib/image/contract';
import { NO_EDITS, type PictureEdits } from '../lib/image/edits';
import type { MeshData } from '../lib/mesh/contract';
import { LOWEST_MM } from '../lib/mesh/loadModel';
import { DEFAULT_NOZZLE, flatStep, layerSteps, MATERIALS, meshStep, NOZZLES } from '../lib/slicer';
import {
  baseOnGrid,
  BASE_MAX_MM,
  clampOr,
  DEFAULT_BASE_THICKNESS,
  DEFAULT_PALETTE_SIZE,
  DEFAULT_SETTINGS,
  lookOf,
  PALETTE_MAX,
  PITCH_MAX,
  PITCH_MIN,
  PRINT_SIZE_MAX,
  PRINT_SIZE_MIN,
  settingsInRange,
  SWATCH_DIAMETER_MAX,
  SWATCH_DIAMETER_MIN,
  type PrintLook,
} from './defaults';
import type { AppState, ImageSetup, OpenModel, OpenPicture, PersistNotice, SavedRecipe } from './useAppStore';

type Saved = Partial<Record<keyof AppState | 'libraryRev', unknown>>;

const V2_PALETTE_SIZE = 8;
const V2_TARGET = '#7b2cbf';
const V2_PRESET = '#ff6b35';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isRgb = (v: unknown): v is RGB => isObject(v) && isNumber(v.r) && isNumber(v.g) && isNumber(v.b);
const isLayer = (v: unknown): v is Layer =>
  isObject(v) && typeof v.filamentId === 'string' && isNumber(v.thickness);
const isTriple = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(isNumber);

export function migratePersistedState(persisted: unknown, version: number): Partial<AppState> {
  const s: Saved = isObject(persisted) ? { ...persisted } : {};
  const notice: PersistNotice[] = [];
  if (version < 2) {
    if (isObject(s.settings) && s.settings.layerStep === 0.04) {
      s.settings = { ...s.settings, layerStep: 0.08 };
      notice.push('layerStep');
    }
    const slots = list(s.amsSlots);
    const base = s.baseFilamentId === undefined ? DEFAULT_BASE : s.baseFilamentId;
    if (
      slots.length === LEGACY_AMS_PRESET.length &&
      slots.every((id, i) => id === LEGACY_AMS_PRESET[i]) &&
      base === DEFAULT_BASE
    ) {
      s.amsSlots = DEFAULT_AMS_PRESET.slice();
      notice.push('ams');
    }
  }
  if (version < 3) {
    if (s.baseThickness === 0.6 || s.baseThickness === 0.64) s.baseThickness = DEFAULT_BASE_THICKNESS;
    if (isObject(s.settings) && isRgb(s.settings.base) && rgbToHex(s.settings.base) === '#ffffff') {
      s.settings = { ...s.settings, base: DEFAULT_SETTINGS.base };
    }
    if (Array.isArray(s.filaments)) {
      s.filaments = measuredLibrary(s);
      notice.push('library');
    }
    if (s.paletteSize === V2_PALETTE_SIZE) s.paletteSize = DEFAULT_PALETTE_SIZE;
    if (list(s.recentTargets).includes(V2_PRESET)) {
      delete s.recentTargets;
      if (s.targetHex === V2_TARGET) delete s.targetHex;
    }
  }
  // everybody lands on the picture tab once
  if (version < 4 && s.mode === 'swatch') {
    const settings = isObject(s.settings) ? s.settings : {};
    const looks = isObject(s.looks) ? s.looks : {};
    const image = isObject(looks.image) ? looks.image : lookOf(DEFAULT_SETTINGS, DEFAULT_BASE_THICKNESS);
    const { baseThickness, ...look } = image;
    s.looks = { ...looks, swatch: { ...settings, baseThickness: s.baseThickness } };
    s.settings = { ...settings, ...look };
    s.baseThickness = baseThickness;
    s.mode = 'image';
  }
  if (notice.length) s.persistNotice = notice;
  return s as Partial<AppState>;
}

function measuredLibrary(s: Saved): unknown[] {
  const builtIn = new Set(DEFAULT_FILAMENTS.map((f) => f.id));
  const used = new Set<unknown>([s.baseFilamentId, ...list(s.amsSlots)]);
  for (const r of list(s.savedRecipes)) {
    if (isObject(r)) for (const l of list(r.layers)) if (isLayer(l)) used.add(l.filamentId);
  }
  const kept = list(s.filaments).filter(
    (f) =>
      isObject(f) &&
      typeof f.id === 'string' &&
      !builtIn.has(f.id) &&
      (!RETIRED_FILAMENTS.includes(f.id) || used.has(f.id)),
  );
  return [...DEFAULT_FILAMENTS, ...kept];
}

const MESH_HEIGHT_MAX = 1000;

function shippedValues(saved: Filament[]): Filament[] {
  return saved.map((f) => {
    const shipped = DEFAULT_FILAMENTS.find((d) => d.id === f.id);
    if (!shipped || !f.km || f.calibratedAt !== undefined) return f;
    if (f.hex.toLowerCase() !== shipped.hex) return { ...f, km: undefined };
    return spoolData(f) === spoolData(shipped) ? f : { ...f, td: shipped.td, km: shipped.km };
  });
}

export function spoolData(f: Filament): string {
  return JSON.stringify([f.hex.toLowerCase(), f.td, f.km?.k ?? null, f.km?.s ?? null]);
}

export function mergePersistedState(persisted: unknown, current: AppState): AppState {
  const p: Saved = isObject(persisted) ? persisted : {};
  const oneOf = <T>(v: unknown, options: readonly T[], fallback: T): T =>
    options.includes(v as T) ? (v as T) : fallback;
  const flag = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

  const saved = list(p.filaments).map(asFilament).filter((f): f is Filament => f !== null);
  const library = p.libraryRev === LIBRARY_REV ? saved : shippedValues(saved);
  const notice = Array.isArray(p.persistNotice) ? [...(p.persistNotice as PersistNotice[])] : [];
  if (library.some((f, i) => f !== saved[i])) notice.push('libraryUpdate');
  const lang = oneOf(p.lang, ['zh', 'en'] as const, current.lang);
  const filaments = localizeSpools(library.length > 0 ? library : current.filaments, lang);
  const filamentMap = new Map(filaments.map((f) => [f.id, f]));
  const known = (id: unknown): string | null => (typeof id === 'string' && filamentMap.has(id) ? id : null);

  const settings = asSettings(p.settings);
  const slots = list(p.amsSlots);
  const hexes = list(p.recentTargets).filter(isHex);
  const targetHex = isHex(p.targetHex) ? p.targetHex : current.targetHex;
  const side = (v: unknown, fallback: number) => clampOr(v, PRINT_SIZE_MIN, PRINT_SIZE_MAX, fallback);

  return {
    ...current,
    filaments,
    filamentMap,
    missingFilaments: list(p.missingFilaments).filter((id): id is string => known(id) !== null),
    settings,
    amsSlots: slots.length > 0 ? current.amsSlots.map((_, i) => known(slots[i])) : current.amsSlots,
    baseFilamentId: p.baseFilamentId === null ? null : (known(p.baseFilamentId) ?? current.baseFilamentId),
    baseThickness: baseOnGrid(clampOr(p.baseThickness, 0, BASE_MAX_MM, current.baseThickness), settings),
    targetHex,
    targetColor: hexToRgb(targetHex),
    recentTargets: hexes.length > 0 ? hexes : current.recentTargets,
    feasibilityThreshold: clampOr(p.feasibilityThreshold, 1, 50, current.feasibilityThreshold),
    savedRecipes: list(p.savedRecipes)
      .filter(isSavedRecipe)
      .map((r) => (r.settings ? { ...r, settings: asSettings(r.settings) } : r)),
    mode: oneOf(p.mode, ['swatch', 'image', 'mesh'] as const, current.mode),
    paletteSize: Math.round(clampOr(p.paletteSize, 2, PALETTE_MAX, current.paletteSize)),
    colorSwaps: isSwaps(p.colorSwaps) ? p.colorSwaps : {},
    printer: oneOf(p.printer, [...PRINTERS.map((x) => x.id), OTHER_PRINTER], current.printer),
    material: oneOf(p.material, MATERIALS, current.material),
    physicalWidth: side(p.physicalWidth, current.physicalWidth),
    physicalHeight: side(p.physicalHeight, current.physicalHeight),
    userWidth: isNumber(p.userWidth) ? side(p.userWidth, current.physicalWidth) : null,
    printPitch: clampOr(p.printPitch, PITCH_MIN, PITCH_MAX, current.printPitch),
    minRegionMm2: clampOr(p.minRegionMm2, 0, 25, current.minRegionMm2),
    aspectLocked: flag(p.aspectLocked, current.aspectLocked),
    looks: asLooks(p.looks),
    swatchDiameter: clampOr(p.swatchDiameter, SWATCH_DIAMETER_MIN, SWATCH_DIAMETER_MAX, current.swatchDiameter),
    meshLayerMm: oneOf(p.meshLayerMm, layerSteps(settings.nozzle), meshStep(settings.nozzle)),
    meshColorKind: oneOf(p.meshColorKind, ['own', 'solid', 'image'] as const, current.meshColorKind),
    meshSolidHex: isHex(p.meshSolidHex) ? p.meshSolidHex : current.meshSolidHex,
    meshMapping: oneOf(p.meshMapping, ['cylindrical', 'spherical', 'topDown', 'uv'] as const, current.meshMapping),
    meshHeightMm: clampOr(p.meshHeightMm, LOWEST_MM, MESH_HEIGHT_MAX, current.meshHeightMm),
    meshImageTurn: Math.round(clampOr(p.meshImageTurn, 0, 359, current.meshImageTurn)),
    meshColors: Math.round(clampOr(p.meshColors, 1, 8, current.meshColors)),
    lang,
    theme: oneOf(p.theme, ['dark', 'light'] as const, current.theme),
    advancedMode: flag(p.advancedMode, current.advancedMode),
    persistNotice: notice.length > 0 ? notice : null,
  };
}

export function asFilament(v: unknown): Filament | null {
  if (!isObject(v) || typeof v.id !== 'string' || !v.id) return null;
  const hex = isHex(v.hex) ? v.hex : isRgb(v.color) ? rgbToHex(v.color) : null;
  if (!hex) return null;
  const { km, tdRgb, tdRgbTransmissive, ...rest } = v;
  return {
    ...rest,
    id: v.id,
    name: typeof v.name === 'string' ? v.name : v.id,
    brand: typeof v.brand === 'string' ? v.brand : '',
    hex,
    color: hexToRgb(hex),
    td: clampOr(v.td, 0.05, 50, 1.5),
    ...(isTriple(tdRgb) ? { tdRgb: tdRgb as Filament['tdRgb'] } : {}),
    ...(isTriple(tdRgbTransmissive) ? { tdRgbTransmissive: tdRgbTransmissive as Filament['tdRgb'] } : {}),
    ...(isObject(km) && isTriple(km.k) && isTriple(km.s) ? { km: km as unknown as Filament['km'] } : {}),
  };
}

function asSettings(v: unknown): PrintSettings {
  const p = (isObject(v) ? v : {}) as Partial<Record<keyof PrintSettings, unknown>>;
  const d = DEFAULT_SETTINGS;
  const nozzle = NOZZLES.find((n) => n === p.nozzle) ?? DEFAULT_NOZZLE;
  return settingsInRange({
    base: isRgb(p.base) ? p.base : d.base,
    layerStep: clampOr(p.layerStep, layerSteps(nozzle)[0], Math.round(70 * nozzle) / 100, flatStep(nozzle)),
    nozzle,
    colorLayers: p.colorLayers as number,
    reliefMm: p.reliefMm as number,
    model: p.model === 'beerLambert' ? 'beerLambert' : 'kubelkaMunk',
    viewingMode: p.viewingMode === 'transmissive' ? 'transmissive' : 'reflective',
    illuminant: isRgb(p.illuminant) ? p.illuminant : d.illuminant,
    printFlipped: p.printFlipped === true,
    addWhiteTop: p.addWhiteTop === true,
    whiteTopThickness: p.whiteTopThickness as number,
  });
}

function asLooks(v: unknown): AppState['looks'] {
  const p = isObject(v) ? v : {};
  const look = (x: unknown): PrintLook | undefined =>
    isObject(x) ? lookOf(asSettings(x), clampOr(x.baseThickness, 0, BASE_MAX_MM, DEFAULT_BASE_THICKNESS)) : undefined;
  const [swatch, image] = [look(p.swatch), look(p.image)];
  return { ...(swatch ? { swatch } : {}), ...(image ? { image } : {}) };
}

const isSwaps = (v: unknown): v is ColorSwaps =>
  isObject(v) && Object.entries(v).every(([own, hex]) => isHex(own) && isHex(hex));

function isImageSetup(v: unknown): v is ImageSetup {
  return (
    isObject(v) &&
    ['paletteSize', 'physicalWidth', 'physicalHeight', 'printPitch', 'minRegionMm2'].every((k) => isNumber(v[k])) &&
    typeof v.aspectLocked === 'boolean' &&
    (v.colorSwaps === undefined || isSwaps(v.colorSwaps))
  );
}

export function isSavedRecipe(v: unknown): v is SavedRecipe {
  if (!isObject(v) || typeof v.id !== 'string' || typeof v.name !== 'string') return false;
  if (!isHex(v.targetHex) || !Array.isArray(v.amsSlots) || !list(v.layers).every(isLayer)) return false;
  if (!Array.isArray(v.layers) || !isNumber(v.baseThickness) || !isNumber(v.deltaE)) return false;
  const snap = v.imageSnapshot;
  if (snap === undefined) return true;
  return (
    isObject(snap) &&
    list(snap.bins).every((b) => isObject(b) && isHex(b.hex)) &&
    Array.isArray(snap.bins) &&
    isNumber(snap.meanDeltaE) &&
    isNumber(snap.maxDeltaE) &&
    (snap.setup === undefined || isImageSetup(snap.setup))
  );
}

function isPixels(v: unknown): v is SourceImage {
  return (
    isObject(v) &&
    v.rgba instanceof Uint8ClampedArray &&
    isNumber(v.width) &&
    isNumber(v.height) &&
    v.width > 0 &&
    v.rgba.length === v.width * v.height * 4
  );
}

export function asOpenPicture(v: unknown): OpenPicture | null {
  if (!isObject(v) || !isPixels(v.source)) return null;
  if (isPixels(v.original) && isObject(v.edits)) {
    const edits = { ...NO_EDITS, ...(v.edits as Partial<PictureEdits>) };
    return { source: v.source, original: v.original, edits };
  }
  return { source: v.source, original: v.source, edits: NO_EDITS };
}

export function asOpenModel(v: unknown): OpenModel | null {
  if (!isObject(v) || !isObject(v.mesh)) return null;
  const m = v.mesh;
  const sound =
    m.positions instanceof Float32Array &&
    m.positions.length > 0 &&
    m.positions.length % 9 === 0 &&
    (m.uv === null || m.uv instanceof Float32Array) &&
    (m.texture === null || isPixels(m.texture)) &&
    isTriple(m.size) &&
    isNumber(m.unitMm) &&
    isObject(m.source);
  if (!sound) return null;
  const image = isPixels(v.image) && typeof v.image.name === 'string' ? v.image : null;
  return { mesh: m as unknown as MeshData, image: image as OpenModel['image'] };
}
