import { afterEach, describe, expect, it, vi } from 'vitest';
import LZString from 'lz-string';
import {
  applyShareState,
  copyShareUrl,
  decodeShareState,
  encodeShareState,
  openShareLink,
  shareStateOf,
  type ShareState,
} from '../useShareUrl';
import { useToastStore } from '../../components/Layout/Toast';
import { hexToRgb } from '../../lib/color/conversion';
import { SURFACES } from '../../store/defaults';
import { asFilament, spoolData } from '../../store/persist';
import { useAppStore } from '../../store/useAppStore';

const own = asFilament({
  id: 'user_abc',
  name: 'Sunset',
  brand: 'eSun',
  hex: '#ff8800',
  td: 2.5,
  km: { k: [1, 2, 3], s: [0.5, 0.6, 0.7] },
})!;

const SAMPLE: ShareState = {
  mode: 'swatch',
  targetHex: '#7b2cbf',
  amsSlots: ['bambu-cyan', 'user_abc', null, 'bambu-black'],
  baseFilamentId: 'bambu-white',
  baseThickness: 0.6,
  layerStep: 0.12,
  colorLayers: 5,
  backlit: true,
  lamp: '#ffe0c0',
  faceDown: true,
  whiteCap: 0.84,
  reliefMm: 1.2,
  darkSurface: true,
  model: 'beerLambert',
  layers: [
    { filamentId: 'bambu-white', thickness: 0.6 },
    { filamentId: 'user_abc', thickness: 0.24 },
    { filamentId: 'bambu-cyan', thickness: 0.12 },
  ],
  spools: [own],
};

const reset = () => useAppStore.setState(useAppStore.getInitialState(), true);
const linkOfStore = () => decodeShareState(encodeShareState(shareStateOf(useAppStore.getState())))!;

function inputs() {
  const s = useAppStore.getState();
  const spool = (id: string | null) => {
    const f = id ? s.filamentMap.get(id) : undefined;
    return f ? [f.name, spoolData(f)] : null;
  };
  return {
    mode: s.mode,
    targetHex: s.targetHex,
    slots: s.amsSlots.map(spool),
    base: spool(s.baseFilamentId),
    baseThickness: s.baseThickness,
    settings: s.settings,
    layers: s.manualLayers?.map((l) => [spool(l.filamentId), l.thickness]) ?? null,
  };
}

function sender() {
  const s = useAppStore.getState();
  s.addFilament(own);
  s.updateFilament('bambu-cyan', { km: { k: [5, 1, 0.2], s: [1, 1, 1] }, calibratedAt: 9 });
  s.setTargetHex('#336699');
  ['bambu-cyan', 'user_abc', null, 'bambu-red'].forEach((id, i) => s.setSlot(i, id));
  s.setBaseFilament(null);
  s.setSettings({
    layerStep: 0.12,
    colorLayers: 5,
    viewingMode: 'transmissive',
    illuminant: hexToRgb('#ffe0c0'),
    printFlipped: true,
    addWhiteTop: true,
    whiteTopThickness: 0.8,
    base: SURFACES.dark,
    model: 'beerLambert',
  });
  s.setBaseThickness(1);
}

describe('encode and decode', () => {
  it('round-trips every field', () => {
    const encoded = encodeShareState(SAMPLE);
    expect(encoded.startsWith('v2~')).toBe(true);
    expect(decodeShareState(encoded)).toEqual(SAMPLE);
    expect(decodeShareState(`#${encoded}`)).toEqual(SAMPLE);
  });

  it('round-trips no base, no cap, no edits', () => {
    const plain: ShareState = {
      ...SAMPLE,
      amsSlots: [null, null, null, null],
      baseFilamentId: null,
      backlit: false,
      lamp: null,
      faceDown: false,
      whiteCap: null,
      reliefMm: 0,
      darkSurface: false,
      model: 'kubelkaMunk',
      layers: null,
      spools: [],
    };
    expect(decodeShareState(encodeShareState(plain))).toEqual(plain);
  });

  it('still reads a v1 link', () => {
    // mp and mt only turn up in old links
    const raw =
      '#v1?t=7b2cbf&ams=bambu-cyan,bambu-magenta,bambu-yellow,bambu-black&base=bambu-white&bt=0.60&mp=1.60&mt=3.50';
    const decoded = decodeShareState(raw)!;
    expect(decoded.targetHex).toBe('#7b2cbf');
    expect(decoded.amsSlots).toEqual(['bambu-cyan', 'bambu-magenta', 'bambu-yellow', 'bambu-black']);
    expect(decoded.baseFilamentId).toBe('bambu-white');
    expect(decoded.baseThickness).toBeCloseTo(0.6, 2);
    expect(decoded.layerStep).toBeUndefined();
    expect(decoded.mode).toBe('swatch');
  });

  it('ignores a layer height no printer preset has', () => {
    const decoded = decodeShareState('#v1?t=7b2cbf&ls=0.04&cl=x')!;
    expect([decoded.layerStep, decoded.colorLayers]).toEqual([undefined, undefined]);
  });

  it.each([
    ['an empty payload', '#v2~'],
    ['no version', '#nope'],
    ['an unknown version', '#v9~garbage'],
    ['one far too long', `#v1?t=${'a'.repeat(9000)}`],
  ])('returns null for %s', (_, hash) => {
    expect(decodeShareState(hash)).toBeNull();
  });

  it.each(['#v2~y', '#v2~z', '#v2~~~~', '#v2~%%%', '#v2~AAAA', '#v1?%E0%A4%A'])('never throws: %s', (hash) => {
    expect(() => decodeShareState(hash)).not.toThrow();
  });
});

describe('from one browser to another', () => {
  it('the receiver ends up with the inputs of the sender', () => {
    sender();
    const sent = inputs();
    const link = linkOfStore();
    reset();
    const s = useAppStore.getState();
    s.setSettings({ colorLayers: 7, reliefMm: 2 });
    s.setTargetHex('#000000');
    s.setSlot(2, 'bambu-blue');
    expect(inputs()).not.toEqual(sent);
    applyShareState(link);
    expect(inputs()).toEqual(sent);
  });

  it('a hand-edited swatch arrives as it was', () => {
    const stack = [
      { filamentId: 'bambu-white', thickness: 0.84 },
      { filamentId: 'bambu-cyan', thickness: 0.16 },
      { filamentId: 'bambu-magenta', thickness: 0.08 },
    ];
    useAppStore.getState().setMode('swatch');
    useAppStore.getState().setManualLayers(stack);
    const link = linkOfStore();
    reset();
    useAppStore.getState().setSlot(1, null);
    applyShareState(link);
    expect(useAppStore.getState().manualLayers).toEqual(stack);
  });

  it('the receiver keeps their nozzle and prints the nearest layer height', () => {
    useAppStore.getState().setSettings({ layerStep: 0.2 });
    const link = linkOfStore();
    reset();
    useAppStore.getState().setNozzle(0.6);
    applyShareState(link);
    const { settings, baseThickness } = useAppStore.getState();
    expect([settings.nozzle, settings.layerStep, baseThickness]).toEqual([0.6, 0.18, 0.84]);
  });

  it('layers that fit no layer grid are solved again', () => {
    applyShareState(
      decodeShareState('#v1?t=336699&ams=bambu-white,bambu-cyan,,&base=bambu-white&bt=0.84&ml=b:0.84,1:0.05')!,
    );
    expect(useAppStore.getState().manualLayers).toBeNull();
  });

  it('a link from before the new keys is front-lit, upright, without a cap, and keeps the base', () => {
    const s = useAppStore.getState();
    s.setSettings({ viewingMode: 'transmissive', printFlipped: true, addWhiteTop: true });
    s.setBaseFilament('bambu-yellow');
    const query = 'm=swatch&t=336699&ams=bambu-cyan%2Cbambu-magenta%2C%2C&bt=0.84&ls=0.08&cl=6';
    applyShareState(decodeShareState(`#v2~${LZString.compressToEncodedURIComponent(query)}`)!);
    const { settings, baseFilamentId, amsSlots, targetHex } = useAppStore.getState();
    expect([settings.viewingMode, settings.printFlipped, settings.addWhiteTop]).toEqual(['reflective', false, false]);
    expect(baseFilamentId).toBe('bambu-yellow');
    expect(amsSlots).toEqual(['bambu-cyan', 'bambu-magenta', null, null]);
    expect(targetHex).toBe('#336699');
  });

  const spools = [1, {}, null, { id: 'a', h: 'ff0000', td: 1e99, k: [-1, 0, 0] }];

  it.each([
    'ams=,,,,,,,,&base=&bt=NaN&ls=abc&cl=1e9&wt=-3&rl=1e99',
    'bt=9&cl=99&wt=3&rl=3&v=t&f=1&il=zzzzzz',
    `ams=a,a,a,a&ml=9:1,b:x,,::&sp=${encodeURIComponent(JSON.stringify(spools))}`,
    'sp=%7Bnot%20json',
    `ams=${'x'.repeat(500)}&base=${'y'.repeat(500)}`,
    `ml=${Array(100).fill('0:0.08').join(',')}`,
  ])('nonsense in a link leaves a state that works: %s', (query) => {
    const link = decodeShareState(`#v1?${query}`);
    expect(link).not.toBeNull();
    expect(() => applyShareState(link!)).not.toThrow();
    const s = useAppStore.getState();
    expect(s.baseThickness).toBeLessThanOrEqual(1.7);
    expect(s.settings.colorLayers).toBeLessThanOrEqual(8);
    expect(s.settings.whiteTopThickness ?? 0).toBeLessThanOrEqual(3.2);
    expect(s.settings.reliefMm ?? 0).toBeLessThanOrEqual(3);
    expect(s.amsSlots).toHaveLength(4);
    for (const id of [...s.amsSlots, s.baseFilamentId]) expect(id === null || s.filamentMap.has(id)).toBe(true);
    for (const f of s.filaments) expect(Number.isFinite(f.td) && f.td <= 50).toBe(true);
  });
});

describe('spools the link brings along', () => {
  const linkOfSender = () => {
    sender();
    const link = linkOfStore();
    reset();
    return link;
  };

  it('join the library once, under an id of their own', () => {
    const link = linkOfSender();
    const size = useAppStore.getState().filaments.length;
    const first = applyShareState(link);
    expect([first.added, first.missing]).toEqual([2, 0]);
    const ids = useAppStore.getState().amsSlots;
    expect(ids[0]).toMatch(/^link-/);
    expect(ids[1]).toMatch(/^link-/);
    expect(ids[0]).not.toBe(ids[1]);
    expect(useAppStore.getState().filamentMap.get('bambu-cyan')?.calibratedAt).toBeUndefined();

    expect(applyShareState(link).added).toBe(0);
    expect(useAppStore.getState().amsSlots).toEqual(ids);
    expect(useAppStore.getState().filaments).toHaveLength(size + 2);

    useAppStore.getState().updateFilament(ids[1]!, { hex: '#000000' });
    expect(applyShareState(link).added).toBe(1);
    expect(useAppStore.getState().amsSlots[1]).toBe(`${ids[1]}-2`);
  });

  it('a built-in spool deleted here comes back, an unknown one leaves its slot empty', () => {
    useAppStore.getState().removeFilament('bambu-red');
    const opened = applyShareState(decodeShareState('#v1?ams=bambu-red,nobody,,&base=')!);
    expect([opened.added, opened.missing]).toEqual([1, 1]);
    expect(useAppStore.getState().amsSlots).toEqual(['bambu-red', null, null, null]);
    expect(useAppStore.getState().baseFilamentId).toBeNull();
  });

  it('undo brings back what was there, the library too', () => {
    const link = linkOfSender();
    useAppStore.getState().setTargetHex('#123456');
    useAppStore.getState().setManualLayers([{ filamentId: 'bambu-cyan', thickness: 0.16 }]);
    const before = inputs();
    const library = useAppStore.getState().filaments;
    const opened = applyShareState(link);
    expect(inputs()).not.toEqual(before);
    opened.undo();
    expect(inputs()).toEqual(before);
    expect(useAppStore.getState().filaments).toEqual(library);
  });

  it('undo leaves alone what happened to the library since', () => {
    const opened = applyShareState(linkOfSender());
    expect(opened.added).toBeGreaterThan(0);
    const { length } = useAppStore.getState().filaments;
    useAppStore.getState().updateFilament('bambu-red', { td: 3 });
    opened.undo();
    expect(useAppStore.getState().filaments).toHaveLength(length - opened.added);
    expect(useAppStore.getState().filamentMap.get('bambu-red')?.td).toBe(3);
  });
});

describe('the address bar and the clipboard', () => {
  afterEach(() => vi.unstubAllGlobals());

  const visit = (hash: string) => {
    const replaceState = vi.fn();
    const location = { hash, pathname: '/chromastack/', search: '', origin: 'https://example.org' };
    vi.stubGlobal('window', { location, history: { replaceState } });
    return replaceState;
  };

  it('a link is opened, taken out of the address, and can be undone', () => {
    useToastStore.setState({ items: [] });
    const before = useAppStore.getState().targetHex;
    const replaceState = visit('#v1?t=336699&ams=nobody,,,');
    expect(openShareLink()).toBe(true);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/chromastack/');
    expect(useAppStore.getState().targetHex).toBe('#336699');
    const [shown] = useToastStore.getState().items;
    expect(shown.variant).toBe('warn');
    shown.action!.run();
    expect(useAppStore.getState().targetHex).toBe(before);
  });

  it('any other hash stays', () => {
    for (const hash of ['', '#nope']) {
      const replaceState = visit(hash);
      expect(openShareLink()).toBe(false);
      expect(replaceState).not.toHaveBeenCalled();
    }
  });

  it('copying says no when nothing reached the clipboard', async () => {
    visit('');
    const area = { value: '', select: vi.fn() };
    const body = { appendChild: vi.fn(), removeChild: vi.fn() };
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', { createElement: () => area, body, execCommand: () => false });
    expect(await copyShareUrl()).toBe(false);
    expect(area.value).toContain('https://example.org/chromastack/#v2~');
    expect(body.removeChild).toHaveBeenCalled();
  });

  it('and yes when it did', async () => {
    visit('');
    const writeText = vi.fn(async (_url: string) => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyShareUrl()).toBe(true);
    expect(writeText.mock.calls[0][0]).toContain('#v2~');
  });
});
