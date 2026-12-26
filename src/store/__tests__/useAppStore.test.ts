import { describe, expect, it, beforeEach, vi } from 'vitest';
import { adoptSaved, fitPrintSize, saves, STORE_KEY, useAppStore, type AppState } from '../useAppStore';
import { BASE_MAX_MM } from '../defaults';
import { hexToRgb } from '../../lib/color/conversion';
import type { Filament } from '../../lib/color/mixing';
import type { QuantizedImage, BatchSolveResult } from '../../lib/image/contract';
import type { RecipeResult } from '../../lib/optimizer/solveRecipe';
import { columnOnGrid } from '../../lib/export/printPlan';
import { IMAGE_STYLES } from '../../lib/image/style';
import { NOZZLES } from '../../lib/slicer';

describe('fitPrintSize', () => {
  const img = { width: 400, height: 300 };
  it('locks aspect from the width', () => {
    expect(fitPrintSize({ width: 80 }, 80, 80, img)).toEqual({ physicalWidth: 80, physicalHeight: 60 });
  });
  it('locks aspect from the height', () => {
    expect(fitPrintSize({ height: 90 }, 80, 60, img)).toEqual({ physicalWidth: 120, physicalHeight: 90 });
  });
  it('scales both sides into range instead of breaking the aspect', () => {
    expect(fitPrintSize({ width: 80 }, 80, 80, { width: 100, height: 1000 })).toEqual({
      physicalWidth: 25.6,
      physicalHeight: 256,
    });
  });
  it('clamps freely when unlocked', () => {
    expect(fitPrintSize({ width: 999, height: 3 }, 80, 80, null)).toEqual({
      physicalWidth: 256,
      physicalHeight: 10,
    });
  });
});

describe('store actions', () => {
  beforeEach(() => useAppStore.getState().resetAll());

  it('does not save the recipe of the target before a failed solve', () => {
    useAppStore.getState().setMode('swatch');
    const layers = [{ filamentId: 'bambu-cyan', thickness: 0.16 }];
    const lab = { l: 50, a: 0, b: 0 };
    useAppStore.getState().applyRecipe({
      layers,
      predicted: { r: 0, g: 0, b: 0 },
      predictedLab: lab,
      targetLab: lab,
      deltaE: 1,
      totalHeight: 0.16,
    });
    useAppStore.setState({ solveFailed: true, targetHex: '#123456' });
    useAppStore.getState().saveCurrentRecipe('x');
    expect(useAppStore.getState().savedRecipes).toHaveLength(0);
    const edited = [{ filamentId: 'bambu-cyan', thickness: 0.24 }];
    useAppStore.getState().setManualLayers(edited);
    useAppStore.getState().saveCurrentRecipe('x');
    expect(useAppStore.getState().savedRecipes[0].layers).toEqual(edited);
  });

  it('a hand-edited stack goes with a spool it uses', () => {
    const stack = [{ filamentId: 'bambu-cyan', thickness: 0.16 }];
    useAppStore.getState().setManualLayers(stack);
    useAppStore.getState().removeFilament('bambu-red');
    expect(useAppStore.getState().manualLayers).toEqual(stack);
    useAppStore.getState().removeFilament('bambu-cyan');
    expect(useAppStore.getState().manualLayers).toBeNull();
  });

  it('applyRecipe keeps a loaded manual stack', () => {
    const layers = [{ filamentId: 'bambu-cyan', thickness: 0.16 }];
    useAppStore.getState().setManualLayers(layers);
    useAppStore.getState().applyRecipe({ layers: [], deltaE: 3 } as unknown as RecipeResult);
    expect(useAppStore.getState().manualLayers).toEqual(layers);
  });

  it('setSourceImage applies the image aspect and clears stale results', () => {
    useAppStore.getState().setSourceImage({ rgba: new Uint8ClampedArray(4 * 8), width: 4, height: 2 });
    const s = useAppStore.getState();
    expect([s.physicalWidth, s.physicalHeight]).toEqual([80, 40]);
    expect(s.quantized).toBeNull();
  });

  it('a new picture locks its aspect again, a saved one keeps its size', () => {
    const wide = { rgba: new Uint8ClampedArray(4 * 8), width: 4, height: 2 };
    const square = { rgba: new Uint8ClampedArray(4 * 4), width: 2, height: 2 };
    const { setSourceImage, setAspectLocked, resizePrint } = useAppStore.getState();
    setSourceImage(wide);
    setAspectLocked(false);
    resizePrint({ height: 80 });
    setSourceImage(wide, { keepSize: true });
    let s = useAppStore.getState();
    expect([s.aspectLocked, s.physicalWidth, s.physicalHeight]).toEqual([false, 80, 80]);
    setSourceImage(square);
    s = useAppStore.getState();
    expect([s.aspectLocked, s.physicalWidth, s.physicalHeight]).toEqual([true, 80, 80]);
    expect(s.originalImage).toBe(square);
    setSourceImage(wide, { original: square });
    expect(useAppStore.getState().originalImage).toBe(square);
  });

  it('swatch and image mode keep their own look', () => {
    const { setMode, setSettings, setBaseThickness } = useAppStore.getState();
    setBaseThickness(1.16);
    setMode('image');
    setSettings(IMAGE_STYLES.backlit);
    const lit = useAppStore.getState();
    setMode('swatch');
    let s = useAppStore.getState();
    expect([s.settings.viewingMode, s.settings.printFlipped, s.baseThickness]).toEqual(['reflective', false, 1.16]);
    setMode('mesh');
    setMode('image');
    s = useAppStore.getState();
    expect(s.settings).toEqual(lit.settings);
    expect(s.baseThickness).toBe(lit.baseThickness);
    setSettings({ layerStep: 0.12 });
    setMode('swatch');
    expect(useAppStore.getState().settings.layerStep).toBe(0.12);
    expect(baseFits()).toBe(true);
  });

  it('setQuantized keeps the batch only when the bins are unchanged', () => {
    const q = (hex: string) =>
      ({
        width: 1,
        height: 1,
        bins: [{ id: 'bin_0', color: { r: 0, g: 0, b: 0 }, hex, weight: 1, pixelCount: 1 }],
        pixelToBin: new Uint16Array(1),
        originalRgba: new Uint8ClampedArray(4),
      }) as QuantizedImage;
    const batch = { recipes: [] } as unknown as BatchSolveResult;
    useAppStore.getState().setQuantized(q('#000000'));
    useAppStore.getState().setBatch(batch);
    useAppStore.getState().setQuantized(q('#000000'));
    expect(useAppStore.getState().batch).toBe(batch);
    useAppStore.getState().setQuantized(q('#ffffff'));
    expect(useAppStore.getState().batch).toBeNull();
  });

  const baseFits = () => {
    const s = useAppStore.getState();
    const column = { baseFilamentId: s.baseFilamentId, printFlipped: s.settings.printFlipped };
    const layers = [{ filamentId: s.baseFilamentId!, thickness: s.baseThickness }];
    return columnOnGrid(layers, column, s.settings.layerStep, s.settings.nozzle);
  };

  it('keeps the base on the layer grid whatever changes', () => {
    const { setSettings, setBaseThickness } = useAppStore.getState();
    for (const layerStep of [0.08, 0.12, 0.16, 0.2]) {
      for (const printFlipped of [false, true]) {
        setSettings({ layerStep, printFlipped });
        expect(baseFits()).toBe(true);
        setBaseThickness(1.03);
        expect(baseFits()).toBe(true);
      }
    }
  });

  const printed = () => {
    const s = useAppStore.getState();
    return [s.settings.nozzle, s.settings.layerStep, s.baseThickness, s.printPitch, s.minRegionMm2, s.meshLayerMm];
  };

  it('defaults follow the nozzle and come back with it', () => {
    const { setNozzle, setMode } = useAppStore.getState();
    const start = printed();
    expect(start).toEqual([0.4, 0.08, 0.84, 0.4, 1, 0.12]);
    setMode('swatch');
    setNozzle(0.2);
    expect(printed()).toEqual([0.2, 0.08, 0.82, 0.2, 0.25, 0.1]);
    setNozzle(0.8);
    expect(printed()).toEqual([0.8, 0.16, 0.88, 0.8, 4, 0.24]);
    setMode('image');
    expect(printed()).toEqual([0.8, 0.16, 0.88, 0.8, 4, 0.24]);
    setNozzle(0.4);
    expect(printed()).toEqual(start);
    setMode('swatch');
    expect(printed()).toEqual(start);
  });

  it('what was chosen moves to the nearest the nozzle can print', () => {
    const { setNozzle, setSettings, setBaseThickness, setPrintPitch, setMinRegionMm2, setMeshLayerMm } = useAppStore.getState();
    setSettings({ layerStep: 0.2 });
    setBaseThickness(1.2);
    setPrintPitch(0.5);
    setMinRegionMm2(2);
    setMeshLayerMm(0.2);
    setNozzle(0.6);
    expect(printed()).toEqual([0.6, 0.18, 1.2, 0.5, 2, 0.18]);
    setNozzle(0.8);
    expect(printed()).toEqual([0.8, 0.16, 1.2, 0.6, 2, 0.24]);
  });

  it('every nozzle leaves the base on its layers, face down too', () => {
    const { setNozzle, setSettings } = useAppStore.getState();
    for (const n of [...NOZZLES, 0.4]) {
      setNozzle(n);
      for (const printFlipped of [true, false]) {
        setSettings({ printFlipped });
        expect(baseFits()).toBe(true);
      }
    }
  });

  it('a saved recipe opens on the nozzle that is in the printer now', () => {
    useAppStore.getState().setMode('swatch');
    const { setNozzle, setManualLayers, saveCurrentRecipe } = useAppStore.getState();
    setManualLayers([
      { filamentId: 'bambu-white', thickness: 0.84 },
      { filamentId: 'bambu-cyan', thickness: 0.16 },
    ]);
    saveCurrentRecipe('mine');
    const { savedRecipes, loadRecipe } = useAppStore.getState();
    loadRecipe(savedRecipes[0].id);
    expect(useAppStore.getState().manualLayers).toHaveLength(2);
    setNozzle(0.6);
    loadRecipe(savedRecipes[0].id);
    expect(printed().slice(0, 3)).toEqual([0.6, 0.12, 0.78]);
    expect(useAppStore.getState().manualLayers).toBeNull();
    expect(useAppStore.getState().persistNotice).toContain('recipeGrid');
  });

  it('a saved recipe comes back with the settings it was made with', () => {
    useAppStore.getState().setMode('swatch');
    const { setSettings, setManualLayers, saveCurrentRecipe, setTargetHex, setSlot } = useAppStore.getState();
    setSettings({ layerStep: 0.12, viewingMode: 'transmissive' });
    const base = useAppStore.getState().baseThickness;
    const layers = [
      { filamentId: 'bambu-white', thickness: base },
      { filamentId: 'bambu-cyan', thickness: 0.24 },
    ];
    setManualLayers(layers);
    saveCurrentRecipe('mine');
    setSettings({ layerStep: 0.08, viewingMode: 'reflective' });
    setTargetHex('#000000');
    setSlot(1, null);

    const { savedRecipes, loadRecipe } = useAppStore.getState();
    loadRecipe(savedRecipes[0].id);
    const s = useAppStore.getState();
    expect(s.manualLayers).toEqual(layers);
    expect([s.settings.layerStep, s.settings.viewingMode, s.baseThickness]).toEqual([0.12, 'transmissive', base]);
    expect(s.amsSlots[1]).toBe('bambu-cyan');
    expect(s.persistNotice).toBeNull();
  });

  it('a saved image brings back its size and palette', () => {
    const { setSourceImage, setQuantized, setBatch, resizePrint, setPaletteSize } = useAppStore.getState();
    const img = { rgba: new Uint8ClampedArray(4 * 8), width: 4, height: 2 };
    useAppStore.setState({ mode: 'image' });
    setSourceImage(img);
    resizePrint({ width: 120 });
    setPaletteSize(12);
    setQuantized({ bins: [{ hex: '#112233', weight: 1 }] } as unknown as QuantizedImage);
    setBatch({ recipes: [], meanDeltaE: 2, maxDeltaE: 5 } as unknown as BatchSolveResult);
    useAppStore.getState().saveCurrentRecipe('lake');
    resizePrint({ width: 40 });
    setPaletteSize(32);
    useAppStore.getState().setMode('swatch');

    const { savedRecipes, loadRecipe } = useAppStore.getState();
    loadRecipe(savedRecipes[0].id);
    useAppStore.getState().setSourceImage(img);
    const s = useAppStore.getState();
    expect([s.mode, s.paletteSize, s.physicalWidth, s.physicalHeight]).toEqual(['image', 12, 120, 60]);
  });

  it('replaced colours stay through a crop, go with the picture and come back with a recipe', () => {
    const img = () => ({ rgba: new Uint8ClampedArray(4 * 8), width: 4, height: 2 });
    const grid = { bins: [{ id: 'bin_0', hex: '#9fd5f2', color: hexToRgb('#9fd5f2'), weight: 1 }] } as unknown as QuantizedImage;
    const shown = () => useAppStore.getState().quantized?.bins[0].hex;
    const { setSourceImage, setQuantized, swapColor, setBatch } = useAppStore.getState();
    useAppStore.setState({ mode: 'image' });
    setSourceImage(img());
    setQuantized(grid);
    swapColor('#9fd5f2', '#2040a0');
    expect(shown()).toBe('#2040a0');
    setSourceImage(img(), { original: img() });
    setQuantized(grid);
    expect(shown()).toBe('#2040a0');
    setBatch({ recipes: [], meanDeltaE: 2, maxDeltaE: 5 } as unknown as BatchSolveResult);
    useAppStore.getState().saveCurrentRecipe('night');

    setSourceImage(img());
    setQuantized(grid);
    expect(shown()).toBe('#9fd5f2');
    const { savedRecipes, loadRecipe } = useAppStore.getState();
    loadRecipe(savedRecipes[0].id);
    expect(shown()).toBe('#2040a0');
    setSourceImage(img(), { keepSize: true });
    setQuantized(grid);
    expect(shown()).toBe('#2040a0');
  });

  it('leaves out spools that are gone from the library', () => {
    const saved = {
      id: 'r',
      name: 'old',
      createdAt: 1,
      targetHex: '#336699',
      amsSlots: ['bambu-white', 'sold', null, null],
      baseFilamentId: 'bambu-white',
      baseThickness: 0.84,
      layers: [
        { filamentId: 'bambu-white', thickness: 0.84 },
        { filamentId: 'sold', thickness: 0.08 },
      ],
      deltaE: 1,
    };
    useAppStore.setState({ savedRecipes: [saved] });
    useAppStore.getState().loadRecipe('r');
    expect(useAppStore.getState().amsSlots).toEqual(['bambu-white', null, null, null]);
    expect(useAppStore.getState().manualLayers).toBeNull();
  });

  it('a recipe saved on another grid is solved again, and says so', () => {
    const recipe = {
      id: 'r',
      name: 'old',
      createdAt: 1,
      targetHex: '#336699',
      amsSlots: ['bambu-white', 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'],
      baseFilamentId: 'bambu-white',
      baseThickness: 0.6,
      layers: [
        { filamentId: 'bambu-white', thickness: 0.6 },
        { filamentId: 'bambu-cyan', thickness: 0.12 },
      ],
      deltaE: 1,
    };
    useAppStore.setState({ savedRecipes: [recipe] });
    useAppStore.getState().loadRecipe('r');
    expect(useAppStore.getState().manualLayers).toBeNull();
    expect(useAppStore.getState().persistNotice).toContain('recipeGrid');
    expect(baseFits()).toBe(true);
  });
});

describe('filaments and hand edits', () => {
  const stack = [
    { filamentId: 'bambu-white', thickness: 0.84 },
    { filamentId: 'bambu-cyan', thickness: 0.16 },
  ];
  const solved = (layers = stack) => ({ layers, deltaE: 1 }) as unknown as RecipeResult;

  it('a new colour drops the measured values, a new name keeps them', () => {
    const { updateFilament } = useAppStore.getState();
    useAppStore.getState().updateFilament('bambu-cyan', { calibratedAt: 5 });
    const cyan = () => useAppStore.getState().filamentMap.get('bambu-cyan')!;
    updateFilament('bambu-cyan', { name: 'mine', hex: cyan().hex.toUpperCase() });
    expect(cyan().km).toBeDefined();
    updateFilament('bambu-cyan', { hex: '#123456' });
    expect([cyan().km, cyan().calibratedAt]).toEqual([undefined, undefined]);
    expect(cyan().color).toEqual(hexToRgb('#123456'));
    const km = { k: [1, 1, 1], s: [1, 1, 1] } as Filament['km'];
    updateFilament('bambu-cyan', { hex: '#654321', km });
    expect(cyan().km).toBe(km);
  });

  it('the cap and relief leave a hand-edited swatch alone, the layer height does not', () => {
    useAppStore.getState().setMode('swatch');
    const { setSettings, setManualLayers } = useAppStore.getState();
    setManualLayers(stack);
    setSettings({ addWhiteTop: true, whiteTopThickness: 0.8, reliefMm: 1 });
    expect(useAppStore.getState().manualLayers).toEqual(stack);
    setSettings({ viewingMode: 'transmissive' });
    expect(useAppStore.getState().manualLayers).toBeNull();
    setManualLayers(stack);
    setSettings({ layerStep: 0.12 });
    expect(useAppStore.getState().manualLayers).toBeNull();
  });

  it('the look of a picture leaves the swatch stack alone', () => {
    const { setSettings, setManualLayers, setMode, setBaseThickness } = useAppStore.getState();
    setManualLayers(stack);
    setMode('image');
    setSettings(IMAGE_STYLES.backlit);
    setBaseThickness(1.16);
    setMode('swatch');
    expect(useAppStore.getState().manualLayers).toEqual(stack);
    setMode('image');
    setSettings({ colorLayers: 4 });
    expect(useAppStore.getState().manualLayers).toBeNull();
  });

  it('a stack the solver gives anyway is not an edit', () => {
    const { applyRecipe, setManualLayers } = useAppStore.getState();
    setManualLayers(stack);
    applyRecipe(solved(stack.map((l) => ({ ...l }))));
    expect(useAppStore.getState().manualLayers).toBeNull();
    setManualLayers([stack[0]]);
    expect(useAppStore.getState().manualLayers).toEqual([stack[0]]);
    setManualLayers(stack.map((l) => ({ ...l })));
    expect(useAppStore.getState().manualLayers).toBeNull();
  });

  it('a base from outside stays in the slider range', () => {
    useAppStore.getState().setBaseThickness(500);
    expect(useAppStore.getState().baseThickness).toBeLessThanOrEqual(BASE_MAX_MM);
  });

  it('says so when a spool of a saved recipe is gone', () => {
    const recipe = {
      id: 'r',
      name: 'old',
      createdAt: 1,
      targetHex: '#336699',
      amsSlots: ['bambu-white', 'sold', null, null],
      baseFilamentId: 'bambu-white',
      baseThickness: 0.84,
      layers: [
        { filamentId: 'bambu-white', thickness: 0.84 },
        { filamentId: 'sold', thickness: 0.08 },
      ],
      deltaE: 1,
    };
    useAppStore.setState({ savedRecipes: [recipe] });
    useAppStore.getState().loadRecipe('r');
    expect(useAppStore.getState().persistNotice).toEqual(['recipeSpool']);
  });
});

describe('open work coming back', () => {
  const pixels = (w: number, h: number) => ({ rgba: new Uint8ClampedArray(w * h * 4), width: w, height: h });
  const mesh = (uv: Float32Array | null = null) => ({
    positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 30]),
    uv,
    texture: null,
    size: [10, 10, 30],
    unitMm: 1,
    source: { name: 'a.stl', format: 'stl', triangleCount: 1 },
  });

  it('a picture returns without touching the size', () => {
    const source = pixels(4, 2);
    useAppStore.setState({ physicalWidth: 91, physicalHeight: 47, aspectLocked: false });
    useAppStore.getState().restorePicture({ source });
    const s = useAppStore.getState();
    expect([s.sourceImage, s.originalImage, s.physicalWidth, s.physicalHeight]).toEqual([source, source, 91, 47]);
    expect(s.restored.picture).toBe(true);
  });

  it('a size that belongs to another picture is fitted again', () => {
    const back = (physicalWidth: number, physicalHeight: number) => {
      useAppStore.setState({ physicalWidth, physicalHeight, aspectLocked: true, sourceImage: null });
      useAppStore.getState().restorePicture({ source: pixels(4, 2) });
      const s = useAppStore.getState();
      return [s.physicalWidth, s.physicalHeight];
    };
    expect(back(80, 120)).toEqual([80, 40]);
    // 2:1 rounded to 0.1 mm
    expect(back(33.3, 16.7)).toEqual([33.3, 16.7]);
  });

  it('what was opened in the meantime stays', () => {
    const mine = pixels(2, 2);
    useAppStore.getState().setSourceImage(mine);
    useAppStore.getState().restorePicture({ source: pixels(4, 2) });
    expect(useAppStore.getState().sourceImage).toBe(mine);
  });

  it('a model returns with its saved height and colour source', () => {
    const image = { ...pixels(2, 2), name: 'wrap.png' };
    useAppStore.setState({ meshHeightMm: 77, meshColorKind: 'image', meshMapping: 'uv' });
    useAppStore.getState().restoreModel({ mesh: mesh(new Float32Array(6)), image });
    const s = useAppStore.getState();
    expect([s.meshHeightMm, s.meshColorKind, s.meshMapping, s.meshImage]).toEqual([77, 'image', 'uv', image]);
    expect(s.mesh?.size).toEqual([10, 10, 30]);
  });

  it('settings that need what did not return fall back', () => {
    useAppStore.setState({ meshColorKind: 'image', meshMapping: 'uv' });
    useAppStore.getState().restoreModel(null);
    expect(useAppStore.getState().meshColorKind).toBe('solid');
    useAppStore.setState({ meshColorKind: 'own', meshMapping: 'uv', meshHeightMm: 9999 });
    useAppStore.getState().restoreModel({ mesh: mesh(), image: null });
    const s = useAppStore.getState();
    expect([s.meshColorKind, s.meshMapping]).toEqual(['solid', 'cylindrical']);
    expect(s.meshHeightMm).toBeLessThan(9999);
  });
});

describe('another tab', () => {
  const savedBy = (change: (s: AppState) => Partial<AppState>, version = 4) => {
    const s = useAppStore.getState();
    const { partialize } = useAppStore.persist.getOptions();
    return JSON.stringify({ state: partialize!({ ...s, ...change(s) }), version });
  };
  const calibrated = (s: AppState) => ({
    filaments: s.filaments.map((f) => (f.id === 'bambu-cyan' ? { ...f, calibratedAt: 7 } : f)),
  });

  it('its calibration arrives, this tab keeps its own work and writes nothing back', () => {
    useAppStore.getState().setTargetHex('#336699');
    saves.flush();
    const before = localStorage.getItem(STORE_KEY);
    adoptSaved(savedBy((s) => ({ ...calibrated(s), mode: 'mesh', targetHex: '#000000' })));
    const s = useAppStore.getState();
    expect(s.filamentMap.get('bambu-cyan')?.calibratedAt).toBe(7);
    expect([s.mode, s.targetHex]).toEqual(['image', '#336699']);
    expect(saves.waiting()).toBe(false);
    expect(localStorage.getItem(STORE_KEY)).toBe(before);
  });

  it('a change of this tab that was not saved yet goes out with the data of the other tab', () => {
    saves.flush();
    useAppStore.getState().setTargetHex('#336699');
    adoptSaved(savedBy(calibrated));
    saves.flush();
    const { state } = JSON.parse(localStorage.getItem(STORE_KEY)!);
    expect(state.targetHex).toBe('#336699');
    expect(state.filaments.find((f: Filament) => f.id === 'bambu-cyan').calibratedAt).toBe(7);
  });

  it('the same data again changes nothing', () => {
    saves.flush();
    const filaments = useAppStore.getState().filaments;
    adoptSaved(savedBy(() => ({})));
    expect(useAppStore.getState().filaments).toBe(filaments);
  });

  it('a spool deleted there leaves its slot here', () => {
    const { setManualLayers } = useAppStore.getState();
    setManualLayers([{ filamentId: 'bambu-cyan', thickness: 0.16 }]);
    adoptSaved(savedBy((s) => ({ filaments: s.filaments.filter((f) => f.id !== 'bambu-cyan') })));
    const s = useAppStore.getState();
    expect(s.amsSlots).toEqual(['bambu-white', null, 'bambu-magenta', 'bambu-yellow']);
    expect(s.manualLayers).toBeNull();
    expect(s.filamentMap.has('bambu-cyan')).toBe(false);
  });

  it('ignores what it cannot read and stops saving next to a newer build', () => {
    const stop = vi.spyOn(saves, 'stop').mockImplementation(() => {});
    const filaments = useAppStore.getState().filaments;
    adoptSaved('not json');
    adoptSaved('null');
    adoptSaved(savedBy(calibrated, 2));
    expect(stop).not.toHaveBeenCalled();
    adoptSaved(savedBy(calibrated, 5));
    expect(stop).toHaveBeenCalledOnce();
    expect(useAppStore.getState().filaments).toBe(filaments);
    stop.mockRestore();
  });
});
