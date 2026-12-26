import { describe, expect, it } from 'vitest';
import { buildBackup, mergeBackup, parseBackup, untouched, type Backup } from '../backup';
import type { Filament } from '../../lib/color/mixing';
import { hexToRgb } from '../../lib/color/conversion';
import { DEFAULT_AMS_PRESET } from '../../lib/filaments/defaults';
import { useAppStore, type SavedRecipe } from '../useAppStore';

const state = () => useAppStore.getState();

const own = (id: string, over: Partial<Filament> = {}): Filament => ({
  id,
  name: id,
  brand: 'Mine',
  hex: '#336699',
  color: hexToRgb('#336699'),
  td: 2,
  ...over,
});

const recipe = (id: string, createdAt: number): SavedRecipe => ({
  id,
  name: id,
  amsSlots: DEFAULT_AMS_PRESET.slice(),
  baseFilamentId: 'bambu-white',
  baseThickness: 0.84,
  createdAt,
  targetHex: '#123456',
  layers: [{ filamentId: 'bambu-cyan', thickness: 0.08 }],
  deltaE: 2,
});

const km = { k: [1, 2, 3], s: [1, 1, 1] } as NonNullable<Filament['km']>;

function backupOf(change: (s: ReturnType<typeof state>) => Partial<Backup>): Backup {
  const s = state();
  return { ...buildBackup(s, { savedAt: 5 }), ...change(s) };
}

const through = (b: Backup) => parseBackup(JSON.stringify(b))!;

describe('backup file', () => {
  it('holds the library, the recipes and the setup', () => {
    state().addFilament(own('mine'));
    const b = through(buildBackup(state(), { savedAt: 7, cards: [{ v: 1 }], pictures: { r1: { data: 'data:image/png;base64,AA' } } }));
    expect(b.savedAt).toBe(7);
    expect(b.filaments.map((f) => f.id)).toContain('mine');
    expect(b.filaments.find((f) => f.id === 'bambu-cyan')?.km).toBeDefined();
    expect(b.amsSlots).toEqual(DEFAULT_AMS_PRESET);
    expect(b.cards).toEqual([{ v: 1 }]);
    expect(b.pictures?.r1.data).toMatch(/^data:image\/png/);
  });

  it.each(['', 'not json', '[]', '{"app":"other","filaments":[]}', '{"app":"chromastack"}', '{"app":"chromastack","filaments":['])(
    'refuses %j',
    (text) => {
      expect(parseBackup(text)).toBeNull();
    },
  );

  it('drops what does not hold up and keeps the rest', () => {
    const b = parseBackup(
      JSON.stringify({
        app: 'chromastack',
        filaments: [own('ok'), { id: 'no-colour' }, 3],
        savedRecipes: [recipe('r1', 1), { id: 'half' }],
        missingFilaments: ['ok', 4],
        pictures: { r1: { data: 'javascript:alert(1)' }, r2: { data: 'data:image/png;base64,AA', fileWidth: 30.4, fileHeight: 20 } },
        cards: 'x',
      }),
    )!;
    expect(b.filaments.map((f) => f.id)).toEqual(['ok']);
    expect(b.savedRecipes.map((r) => r.id)).toEqual(['r1']);
    expect(b.missingFilaments).toEqual(['ok']);
    expect(b.pictures).toEqual({ r2: { data: 'data:image/png;base64,AA', fileWidth: 30, fileHeight: 20 } });
    expect(b.cards).toBe('x');
  });
});

describe('merging a backup', () => {
  it('a device nobody touched takes everything over', () => {
    expect(untouched(state())).toBe(true);
    const b = through(
      backupOf((s) => ({
        filaments: [...s.filaments.map((f) => (f.id === 'bambu-cyan' ? { ...f, km, calibratedAt: 10 } : f)), own('mine')],
        amsSlots: ['mine', 'bambu-cyan', null, 'gone'],
        baseFilamentId: 'bambu-black',
        printer: 'other',
        material: 'PETG',
        settings: { ...s.settings, layerStep: 0.12, colorLayers: 99 },
        savedRecipes: [recipe('r1', 1)],
        missingFilaments: ['bambu-red', 'gone'],
      })),
    );
    const { patch, report } = mergeBackup(state(), b);
    expect(report).toEqual({ spools: 1, calibrations: 1, recipes: ['r1'], leftOut: 0, setup: true });
    expect(patch.amsSlots).toEqual(['mine', 'bambu-cyan', null, null]);
    expect(patch.baseFilamentId).toBe('bambu-black');
    expect(patch.printer).toBe('other');
    expect(patch.material).toBe('PETG');
    expect(patch.settings?.layerStep).toBe(0.12);
    expect(patch.settings?.colorLayers).toBe(8);
    expect(patch.manualLayers).toBeNull();
    expect(patch.missingFilaments).toEqual(['bambu-red']);
    expect(patch.filamentMap.get('bambu-cyan')?.calibratedAt).toBe(10);
    expect(patch.filamentMap.get('mine')?.td).toBe(2);
  });

  it.each([0.2, 0.6, 0.8])('a restored %s nozzle sizes the image grid and 3D layers as a manual change would', (nozzle) => {
    const clean = state();
    state().setNozzle(nozzle);
    const { printPitch, minRegionMm2, meshLayerMm } = state();
    const { patch } = mergeBackup(clean, through(buildBackup(state(), { savedAt: 1 })));
    expect(patch).toMatchObject({ settings: { nozzle }, printPitch, minRegionMm2, meshLayerMm });
  });

  it('keeps a custom grid and rounds the previous 3D layer to the nearest printable step', () => {
    state().setNozzle(0.8);
    const b = through(buildBackup(state(), { savedAt: 1 }));
    const here = { ...useAppStore.getInitialState(), printPitch: 0.7, minRegionMm2: 2, meshLayerMm: 0.08 };
    const { patch } = mergeBackup(here, b);
    expect(patch).toMatchObject({ printPitch: 0.7, minRegionMm2: 2, meshLayerMm: 0.16 });
  });

  it('and the built-in spools as they were changed over there', () => {
    const b = through(
      backupOf((s) => ({
        filaments: s.filaments.map((f) =>
          f.id === 'bambu-cyan'
            ? { ...f, hex: '#1177aa', km: undefined }
            : f.id === 'bambu-red'
              ? { ...f, name: 'my red' }
              : f,
        ),
      })),
    );
    const { patch, report } = mergeBackup(state(), b);
    expect(patch.filamentMap.get('bambu-cyan')).toMatchObject({ hex: '#1177aa' });
    expect(patch.filamentMap.get('bambu-cyan')?.km).toBeUndefined();
    expect(patch.filamentMap.get('bambu-red')?.name).toBe('my red');
    expect(report.calibrations).toBe(0);
  });

  it.each([
    ['printer', { printer: 'A1 mini' }],
    ['material', { material: 'PETG' as const }],
    ['base', { baseFilamentId: 'bambu-black' }],
    ['AMS', { amsSlots: ['bambu-white', 'bambu-red', null, null] }],
  ])('a device with its own %s keeps its setup', (_, own) => {
    useAppStore.setState(own);
    const { patch, report } = mergeBackup(state(), through(backupOf(() => ({ printer: 'X1C' }))));
    expect(report.setup).toBe(false);
    expect(patch.printer).toBeUndefined();
    expect(patch.amsSlots).toBeUndefined();
    expect(patch.meshLayerMm).toBeUndefined();
    expect(patch.printPitch).toBeUndefined();
  });

  it('a library in use keeps its setup and only gains', () => {
    state().addFilament(own('here'));
    state().setSlot(0, 'here');
    useAppStore.setState({ savedRecipes: [recipe('r1', 5)] });
    const b = through(
      backupOf(() => ({
        filaments: [own('here', { hex: '#ff0000' }), own('there')],
        amsSlots: ['there', null, null, null],
        printer: 'other',
        savedRecipes: [{ ...recipe('r1', 5), name: 'theirs' }, recipe('r2', 9), recipe('r0', 1)],
      })),
    );
    const { patch, report } = mergeBackup(state(), b);
    expect(report).toEqual({ spools: 1, calibrations: 0, recipes: ['r2', 'r0'], leftOut: 0, setup: false });
    expect(patch.amsSlots).toBeUndefined();
    expect(patch.settings).toBeUndefined();
    expect(patch.printer).toBeUndefined();
    expect(patch.filamentMap.get('here')?.hex).toBe('#336699');
    expect(patch.filaments.length).toBe(state().filaments.length + 1);
    expect(patch.savedRecipes.map((r) => [r.id, r.name])).toEqual([
      ['r2', 'r2'],
      ['r1', 'r1'],
      ['r0', 'r0'],
    ]);
  });

  it('a calibration beats none and the newer one beats the older', () => {
    const cal = (id: string, at?: number) => own(id, at ? { km, calibratedAt: at } : {});
    for (const f of [cal('a'), cal('b', 20), cal('c', 20), cal('d', 20)]) state().addFilament(f);
    const b = through(
      backupOf(() => ({
        filaments: [cal('a', 5), cal('b', 30), cal('c', 10), cal('d'), { ...own('e'), calibratedAt: 40 }],
      })),
    );
    const { patch, report } = mergeBackup(state(), b);
    const at = (id: string) => patch.filamentMap.get(id)?.calibratedAt;
    expect([at('a'), at('b'), at('c'), at('d')]).toEqual([5, 30, 20, 20]);
    expect(patch.filamentMap.get('d')?.km).toBeDefined();
    expect(report).toMatchObject({ spools: 1, calibrations: 2 });
  });

  it('the look of the other tab does not leak into the open one', () => {
    useAppStore.getState().setMode('swatch');
    const b = through(
      backupOf((s) => ({
        mode: 'image',
        settings: { ...s.settings, printFlipped: true, model: 'beerLambert' },
      })),
    );
    const { patch } = mergeBackup(state(), b);
    expect(state().mode).toBe('swatch');
    expect(patch.settings?.printFlipped).toBe(false);
    expect(patch.settings?.model).toBe('beerLambert');
    expect(patch.looks?.image?.printFlipped).toBe(true);
  });

  it('spool names follow the language of this device', () => {
    state().setLang('zh');
    const b = through(backupOf((s) => ({ filaments: [...s.filaments, own('bambu-10300', { name: 'PLA Basic Orange' })] })));
    const { patch } = mergeBackup(state(), b);
    expect(patch.filamentMap.get('bambu-10300')?.name).toBe('PLA Basic 橙色');
  });

  it('never goes over a hundred recipes', () => {
    useAppStore.setState({ savedRecipes: Array.from({ length: 98 }, (_, i) => recipe(`mine${i}`, i)) });
    const b = through(backupOf(() => ({ savedRecipes: Array.from({ length: 5 }, (_, i) => recipe(`theirs${i}`, 200 + i)) })));
    const { patch, report } = mergeBackup(state(), b);
    expect(report.recipes).toHaveLength(2);
    expect(report.leftOut).toBe(3);
    expect(patch.savedRecipes).toHaveLength(100);
    expect(patch.savedRecipes.filter((r) => r.id.startsWith('mine'))).toHaveLength(98);
  });
});
