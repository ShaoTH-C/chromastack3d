import { beforeEach, describe, expect, it } from 'vitest';
import { asOpenModel, asOpenPicture, mergePersistedState, migratePersistedState } from '../persist';
import { DEFAULT_PALETTE_SIZE, DEFAULT_TARGET, lookOf, settingsInRange, TARGET_PRESETS } from '../defaults';
import { useAppStore } from '../useAppStore';
import {
  DEFAULT_AMS_PRESET,
  DEFAULT_FILAMENTS,
  LEGACY_AMS_PRESET,
  LIBRARY_REV,
  localizeSpools,
} from '../../lib/filaments/defaults';
import { NO_EDITS } from '../../lib/image/edits';
import { columnOnGrid } from '../../lib/export/printPlan';
import { PRINTERS } from '../../lib/export/bambuProject';

const guessed = (id: string, over = {}) => ({
  id,
  name: id,
  brand: 'Bambu Lab',
  hex: '#0099c6',
  color: { r: 0, g: 0.6, b: 0.78 },
  td: 1.9,
  ...over,
});

const v1State = () => ({
  amsSlots: LEGACY_AMS_PRESET.slice(),
  baseFilamentId: 'bambu-white',
  baseThickness: 0.6,
  filaments: ['bambu-white', 'bambu-cyan', 'polymaker-cyan', 'mine'].map((id) => guessed(id)),
  settings: { base: { r: 1, g: 1, b: 1 }, minLayer: 0.08, maxLayer: 0.32, layerStep: 0.04, model: 'kubelkaMunk' },
  savedRecipes: [
    {
      id: 'r1',
      name: 'x',
      amsSlots: [],
      baseFilamentId: null,
      baseThickness: 0.6,
      createdAt: 1,
      targetHex: '#123456',
      layers: [],
      deltaE: 1,
    },
  ],
  targetHex: '#123456',
});

const load = (saved: unknown, version: number) =>
  mergePersistedState(migratePersistedState(saved, version), useAppStore.getState());

beforeEach(() => useAppStore.getState().resetAll());

it('takes replaced colours only when all of them are colours', () => {
  const swaps = (colorSwaps: unknown) => load({ colorSwaps }, 3).colorSwaps;
  expect(swaps({ '#9fd5f2': '#2040a0' })).toEqual({ '#9fd5f2': '#2040a0' });
  expect(swaps({ '#9fd5f2': 'url(x)' })).toEqual({});
  expect(swaps(undefined)).toEqual({});
});

describe('migrations', () => {
  it('v1: moves untouched defaults and says so', () => {
    const out = migratePersistedState(v1State(), 1);
    expect(out.settings?.layerStep).toBe(0.08);
    expect(out.amsSlots).toEqual(DEFAULT_AMS_PRESET);
    expect(out.persistNotice).toEqual(['layerStep', 'ams', 'library']);
    expect(out.savedRecipes).toHaveLength(1);
  });

  it('v1: leaves a customised AMS and step alone', () => {
    const s = v1State();
    s.amsSlots = ['bambu-cyan', 'bambu-magenta', 'bambu-yellow', 'bambu-trans-blue'];
    s.settings.layerStep = 0.12;
    const out = migratePersistedState(s, 1);
    expect(out.amsSlots).toEqual(s.amsSlots);
    expect(out.settings?.layerStep).toBe(0.12);
    expect(out.persistNotice).toEqual(['library']);
  });

  it('v1: keeps the legacy AMS when the base was changed', () => {
    expect(migratePersistedState({ ...v1State(), baseFilamentId: null }, 1).amsSlots).toEqual(LEGACY_AMS_PRESET);
  });

  it('v3: measured spools replace the guesses, own spools stay', () => {
    const s = load(v1State(), 1);
    for (const f of localizeSpools(DEFAULT_FILAMENTS, s.lang)) expect(s.filamentMap.get(f.id)).toEqual(f);
    expect(s.filamentMap.has('mine')).toBe(true);
    expect(s.filamentMap.has('polymaker-cyan')).toBe(false);
  });

  it('v3: a retired spool still in use survives', () => {
    const s = { ...v1State(), amsSlots: ['polymaker-cyan', 'bambu-white', null, null] };
    expect(load(s, 2).filamentMap.has('polymaker-cyan')).toBe(true);
    expect(load(s, 2).amsSlots).toEqual(['polymaker-cyan', 'bambu-white', null, null]);
  });

  it('v3: untouched base and backing follow the new defaults, changed ones stay', () => {
    const moved = load(v1State(), 2);
    expect(moved.baseThickness).toBe(0.84);
    expect(moved.settings.base.r).toBeCloseTo(0xee / 255, 6);
    const own = v1State();
    own.baseThickness = 1;
    own.settings.base = { r: 0, g: 0, b: 0 };
    expect(load(own, 2).baseThickness).toBe(1);
    expect(load(own, 2).settings.base).toEqual({ r: 0, g: 0, b: 0 });
  });
});

describe('loading saved state', () => {
  it('fills fields the saved state never had', () => {
    const s = load(v1State(), 1);
    expect(s.settings.colorLayers).toBe(6);
    expect(s.settings.viewingMode).toBe('reflective');
    expect(s.targetColor.r).toBeCloseTo(0x12 / 255, 6);
  });

  it('brings back every field the store saves', () => {
    const start = useAppStore.getState();
    const lang = start.lang === 'zh' ? 'en' : 'zh';
    const changed = {
      filaments: localizeSpools([...DEFAULT_FILAMENTS, { ...DEFAULT_FILAMENTS[0], id: 'mine', name: 'mine' }], lang),
      missingFilaments: ['mine'],
      amsSlots: ['bambu-red', null, 'mine', 'bambu-blue'],
      baseFilamentId: 'bambu-yellow',
      baseThickness: 1.02,
      targetHex: '#336699',
      settings: settingsInRange({ ...start.settings, nozzle: 0.6, layerStep: 0.18, colorLayers: 5, viewingMode: 'transmissive' }),
      recentTargets: ['#336699'],
      feasibilityThreshold: 12,
      savedRecipes: v1State().savedRecipes,
      mode: 'mesh' as const,
      paletteSize: 12,
      colorSwaps: { '#9fd5f2': '#2040a0' },
      printer: PRINTERS.find((p) => p.id !== start.printer)!.id,
      material: 'PETG' as const,
      physicalWidth: 91,
      physicalHeight: 47,
      userWidth: 91,
      printPitch: 0.6,
      minRegionMm2: 3,
      aspectLocked: false,
      looks: { image: lookOf({ ...start.settings, viewingMode: 'transmissive', reliefMm: 2, printFlipped: true }, 0.9) },
      swatchDiameter: 60,
      meshLayerMm: 0.24,
      meshColorKind: 'image' as const,
      meshSolidHex: '#123456',
      meshMapping: 'spherical' as const,
      meshImageTurn: 90,
      meshHeightMm: 77,
      meshColors: 3,
      lang,
      theme: 'light' as const,
      advancedMode: true,
    };
    const { partialize } = useAppStore.persist.getOptions();
    const saved = partialize!({ ...start, ...changed } as typeof start) as object;
    expect(Object.keys(saved).sort()).toEqual([...Object.keys(changed), 'libraryRev'].sort());
    const after = mergePersistedState(JSON.parse(JSON.stringify(saved)), start);
    for (const [key, value] of Object.entries(changed)) {
      expect(start[key as keyof typeof start], key).not.toEqual(value);
      expect(after[key as keyof typeof after], key).toEqual(value);
    }
  });

  it('round-trips what it wrote', () => {
    const { setSettings, setTargetHex } = useAppStore.getState();
    setSettings({ layerStep: 0.12, colorLayers: 5, viewingMode: 'transmissive' });
    setTargetHex('#336699');
    const before = useAppStore.getState();
    const after = load(JSON.parse(JSON.stringify(before)), 3);
    expect(after.settings).toEqual(before.settings);
    expect(after.targetHex).toBe('#336699');
    expect(after.baseThickness).toBe(before.baseThickness);
    expect(after.filaments).toEqual(before.filaments);
  });

  it('a save from before the nozzle, or with one nobody makes, prints with 0.4', () => {
    expect(load({ settings: { layerStep: 0.12 } }, 4).settings).toMatchObject({ nozzle: 0.4, layerStep: 0.12 });
    const odd = load({ settings: { nozzle: 0.5, layerStep: 0.3 }, meshLayerMm: 0.3 }, 4);
    expect([odd.settings.nozzle, odd.settings.layerStep, odd.meshLayerMm]).toEqual([0.4, 0.28, 0.12]);
    const fine = load({ settings: { nozzle: 0.2, layerStep: 0.2 }, meshLayerMm: 0.2 }, 4);
    expect([fine.settings.nozzle, fine.settings.layerStep, fine.meshLayerMm]).toEqual([0.2, 0.14, 0.1]);
  });

  it('opens the picture tab once, with the color tab left as it was', () => {
    const { setMode, setSettings, setBaseThickness } = useAppStore.getState();
    setSettings({ reliefMm: 1 });
    setMode('swatch');
    setSettings({ viewingMode: 'transmissive' });
    setBaseThickness(0.6);
    const saved = JSON.parse(JSON.stringify(useAppStore.getState()));
    const once = load(saved, 3);
    expect([once.mode, once.settings.reliefMm, once.settings.viewingMode]).toEqual(['image', 1, 'reflective']);
    expect(once.looks.swatch).toMatchObject({ viewingMode: 'transmissive', baseThickness: saved.baseThickness });
    expect(load({ mode: 'swatch' }, 3).mode).toBe('image');
    expect(load({ mode: 'mesh' }, 3).mode).toBe('mesh');
    expect(load(saved, 4).mode).toBe('swatch');
  });

  it.each([
    ['nothing', null],
    ['text', 'garbage'],
    ['a list', [1, 2, 3]],
    ['nulls', { filaments: null, amsSlots: null, settings: null, targetHex: null, savedRecipes: null }],
    ['wrong types', { filaments: 5, amsSlots: 'x', settings: [], targetHex: 7, savedRecipes: {}, mode: 'video' }],
    ['broken entries', { filaments: [null, {}, { id: 'a' }], amsSlots: [{}, 3], savedRecipes: [null, { id: 'r' }] }],
    ['wild numbers', { baseThickness: -4, paletteSize: 1e9, physicalWidth: 'NaN', settings: { layerStep: 0, colorLayers: 99 } }],
  ])('starts from %s without breaking', (_, saved) => {
    const s = load(saved, 3);
    expect(s.filaments.length).toBeGreaterThan(0);
    expect(s.amsSlots).toHaveLength(4);
    expect(s.targetHex).toMatch(/^#[0-9a-f]{6}$/i);
    expect(['swatch', 'image', 'mesh']).toContain(s.mode);
    expect(s.paletteSize).toBeLessThanOrEqual(64);
    expect(s.settings.colorLayers).toBeLessThanOrEqual(8);
    expect(s.settings.layerStep).toBeGreaterThanOrEqual(0.08);
    expect(Number.isFinite(s.physicalWidth)).toBe(true);
    const column = { baseFilamentId: s.baseFilamentId, printFlipped: s.settings.printFlipped };
    const base = [{ filamentId: s.baseFilamentId!, thickness: s.baseThickness }];
    expect(columnOnGrid(base, column, s.settings.layerStep)).toBe(true);
  });

  it('one damaged spool does not take the library with it', () => {
    const s = load({ filaments: [guessed('ok', { td: 'x' }), { id: 'bad' }] }, 3);
    expect(s.filaments.map((f) => f.id)).toEqual(['ok']);
    expect(s.filaments[0].td).toBe(1.5);
  });
});

describe('library revision', () => {
  const cyan = DEFAULT_FILAMENTS[0];
  const old = { k: [1, 2, 3], s: [1, 1, 1] };
  const saved = (libraryRev: number) => ({
    libraryRev,
    filaments: [
      { ...cyan, km: old },
      { ...DEFAULT_FILAMENTS[1], km: old, calibratedAt: 5 },
      { ...guessed(DEFAULT_FILAMENTS[2].id), hex: '#101010' },
      guessed('mine', { km: old }),
    ],
  });

  it('untouched built-in spools take the shipped values', () => {
    const s = load(saved(LIBRARY_REV - 1), 3);
    expect(s.filamentMap.get(cyan.id)?.km).toEqual(cyan.km);
    expect(s.persistNotice).toEqual(['libraryUpdate']);
  });

  it('calibrated, recoloured and own spools stay, missing ones are not put back', () => {
    const s = load(saved(LIBRARY_REV - 1), 3);
    expect(s.filamentMap.get(DEFAULT_FILAMENTS[1].id)).toMatchObject({ km: old, calibratedAt: 5 });
    expect(s.filamentMap.get(DEFAULT_FILAMENTS[2].id)).toMatchObject({ hex: '#101010' });
    expect(s.filamentMap.get(DEFAULT_FILAMENTS[2].id)?.km).toBeUndefined();
    expect(s.filamentMap.get('mine')?.km).toEqual(old);
    expect(s.filaments).toHaveLength(4);
  });

  it('a recoloured spool from an older build keeps its colour, not the coefficients', () => {
    const red = { ...cyan, name: 'my cyan', hex: '#1177aa', td: 2.2, km: old };
    const s = load({ ...saved(LIBRARY_REV - 1), filaments: [red] }, 3);
    expect(s.filamentMap.get(cyan.id)).toMatchObject({ name: 'my cyan', hex: '#1177aa', td: 2.2 });
    expect(s.filamentMap.get(cyan.id)?.km).toBeUndefined();
  });

  it('the same revision changes nothing', () => {
    const s = load(saved(LIBRARY_REV), 3);
    expect(s.filamentMap.get(cyan.id)?.km).toEqual(old);
    expect(s.persistNotice).toBeNull();
  });

  it('a save from before revisions with shipped values gets no notice', () => {
    expect(load({ filaments: DEFAULT_FILAMENTS }, 3).persistNotice).toBeNull();
  });
});

describe('v2 defaults', () => {
  const v2 = { paletteSize: 8, targetHex: '#7b2cbf', recentTargets: ['#ff6b35', '#7b2cbf'] };

  it('untouched ones follow the new defaults', () => {
    const s = load(v2, 2);
    expect(s.paletteSize).toBe(DEFAULT_PALETTE_SIZE);
    expect(s.recentTargets).toEqual(TARGET_PRESETS);
    expect(s.targetHex).toBe(DEFAULT_TARGET);
  });

  it('chosen ones stay', () => {
    const s = load({ paletteSize: 12, targetHex: '#7b2cbf', recentTargets: ['#123456'] }, 2);
    expect([s.paletteSize, s.targetHex, s.recentTargets]).toEqual([12, '#7b2cbf', ['#123456']]);
    expect(load(v2, 3).paletteSize).toBe(8);
  });
});

describe('open work from IndexedDB', () => {
  const pixels = (w: number, h: number) => ({ rgba: new Uint8ClampedArray(w * h * 4), width: w, height: h });
  const mesh = () => ({
    positions: new Float32Array(9),
    uv: null,
    texture: null,
    size: [1, 1, 1],
    unitMm: 1,
    source: { name: 'a.stl', format: 'stl', triangleCount: 1 },
  });

  it('reads a picture with and without edits', () => {
    const source = pixels(2, 1);
    const original = pixels(4, 2);
    expect(asOpenPicture({ source })).toEqual({ source, original: source, edits: NO_EDITS });
    const edited = asOpenPicture({ source, original, edits: { turns: 1 } });
    expect(edited?.original).toBe(original);
    expect(edited?.edits).toEqual({ ...NO_EDITS, turns: 1 });
  });

  it.each([
    ['nothing', undefined],
    ['text', 'x'],
    ['no pixels', { source: { width: 2, height: 2 } }],
    ['a wrong size', { source: { ...pixels(2, 2), width: 3 } }],
  ])('turns down %s as a picture', (_, v) => {
    expect(asOpenPicture(v)).toBeNull();
  });

  it('reads a model, with its wrap image when that is sound', () => {
    const image = { ...pixels(2, 2), name: 'wrap.png' };
    expect(asOpenModel({ mesh: mesh(), image })?.image).toBe(image);
    expect(asOpenModel({ mesh: mesh(), image: { name: 'x' } })?.image).toBeNull();
  });

  it.each([
    ['nothing', null],
    ['no mesh', { image: null }],
    ['half a triangle', { mesh: { ...mesh(), positions: new Float32Array(4) } }],
    ['plain arrays', { mesh: { ...mesh(), positions: [0, 0, 0, 0, 0, 0, 0, 0, 0] } }],
  ])('turns down %s as a model', (_, v) => {
    expect(asOpenModel(v)).toBeNull();
  });
});
