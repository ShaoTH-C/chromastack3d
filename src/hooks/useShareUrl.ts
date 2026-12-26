import { useEffect } from 'react';
import LZString from 'lz-string';
import { fill } from '../components/Export/planView';
import { toast } from '../components/Layout/Toast';
import { translate } from '../i18n';
import { hexToRgb, rgbToHex } from '../lib/color/conversion';
import type { Filament, Layer, PrintSettings } from '../lib/color/mixing';
import { columnOnGrid } from '../lib/export/printPlan';
import { DEFAULT_FILAMENTS, localizeSpools } from '../lib/filaments/defaults';
import { DEFAULT_COLOR_LAYERS } from '../lib/optimizer/stackTable';
import { layerSteps, nearest, NOZZLES } from '../lib/slicer';
import { RELIEF_MAX_MM, SURFACES } from '../store/defaults';
import { asFilament, spoolData } from '../store/persist';
import { useAppStore, type AppState } from '../store/useAppStore';

export interface ShareState {
  mode: (typeof MODES)[number];
  targetHex: string;
  amsSlots: (string | null)[];
  baseFilamentId: string | null;
  baseThickness: number;
  layerStep: number;
  colorLayers: number;
  backlit: boolean;
  lamp: string | null;
  faceDown: boolean;
  whiteCap: number | null;
  reliefMm: number;
  darkSurface: boolean;
  model: 'kubelkaMunk' | 'beerLambert';
  layers: Layer[] | null;
  spools: Filament[];
}

const MODES = ['swatch', 'image', 'mesh'] as const;
const V1 = 'v1';
const V2 = 'v2';

const MAX_PAYLOAD = 8000;
const MAX_QUERY = 20000;
const MAX_ID = 64;
const MAX_NAME = 80;
const MAX_LAYERS = 24;
const MAX_LAYER_MM = 5;
const MAX_KM = 1000;
const WHITE = { r: 1, g: 1, b: 1 };

const noHash = (hex: string) => hex.replace(/^#/, '');
const asHex = (v: string | null) => (v && /^[0-9a-fA-F]{6}$/.test(v) ? `#${v.toLowerCase()}` : null);
const asId = (v: string) => v.trim().slice(0, MAX_ID) || null;

function between(text: string | null, lo: number, hi: number): number | undefined {
  const v = parseFloat(text ?? '');
  return Number.isFinite(v) && v >= lo && v <= hi ? v : undefined;
}

function layerRefs(s: ShareState): string | null {
  if (!s.layers) return null;
  const refs = s.layers.map((l, i) => {
    const slot = s.amsSlots.indexOf(l.filamentId);
    const ref = i === 0 && l.filamentId === s.baseFilamentId ? 'b' : slot >= 0 ? String(slot) : null;
    return ref && `${ref}:${l.thickness.toFixed(2)}`;
  });
  return refs.every(Boolean) ? refs.join(',') : null;
}

function buildQuery(s: ShareState): string {
  const params = new URLSearchParams();
  params.set('m', s.mode);
  params.set('t', noHash(s.targetHex));
  params.set('ams', s.amsSlots.map((slot) => slot ?? '').join(','));
  params.set('base', s.baseFilamentId ?? '');
  params.set('bt', s.baseThickness.toFixed(2));
  params.set('ls', s.layerStep.toFixed(2));
  params.set('cl', String(s.colorLayers));
  if (s.backlit) params.set('v', 't');
  if (s.backlit && s.lamp) params.set('il', noHash(s.lamp));
  if (s.faceDown) params.set('f', '1');
  if (s.whiteCap !== null) params.set('wt', s.whiteCap.toFixed(2));
  params.set('rl', s.reliefMm.toFixed(2));
  if (s.darkSurface) params.set('sf', 'd');
  if (s.model === 'beerLambert') params.set('mo', 'bl');
  const layers = layerRefs(s);
  if (layers) params.set('ml', layers);
  if (s.spools.length > 0) {
    const spools = s.spools.map((f) => ({ id: f.id, n: f.name, b: f.brand, h: noHash(f.hex), td: f.td, k: f.km?.k, s: f.km?.s, c: f.calibratedAt }));
    params.set('sp', JSON.stringify(spools));
  }
  return params.toString();
}

function parseSpools(text: string | null): Filament[] {
  if (!text) return [];
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const coefficients = (v: unknown) =>
    Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && x >= 0 && x <= MAX_KM);
  return list.slice(0, 5).flatMap((v: unknown) => {
    if (typeof v !== 'object' || v === null) return [];
    const { id, n, b, h, td, k, s, c } = v as Record<string, unknown>;
    const hex = asHex(typeof h === 'string' ? h : null);
    if (typeof id !== 'string' || !asId(id) || !hex) return [];
    return (
      asFilament({
        id: asId(id),
        name: typeof n === 'string' && n.trim() ? n.trim().slice(0, MAX_NAME) : undefined,
        brand: typeof b === 'string' ? b.slice(0, MAX_NAME) : '',
        hex,
        td,
        ...(coefficients(k) && coefficients(s)
          ? { km: { k, s }, ...(typeof c === 'number' && c > 0 ? { calibratedAt: c } : {}) }
          : {}),
      }) ?? []
    );
  });
}

function parseLayers(text: string | null, slots: (string | null)[], base: string | null): Layer[] | null {
  if (!text) return null;
  const layers = text.split(',', MAX_LAYERS + 1).map((part): Layer | null => {
    const [ref, mm] = part.split(':');
    const filamentId = ref === 'b' ? base : /^[0-3]$/.test(ref) ? slots[Number(ref)] : null;
    const thickness = between(mm ?? null, 0.01, MAX_LAYER_MM);
    return filamentId && thickness !== undefined ? { filamentId, thickness } : null;
  });
  return layers.length <= MAX_LAYERS && layers.every((l): l is Layer => l !== null) ? layers : null;
}

function parseQuery(query: string): Partial<ShareState> {
  const params = new URLSearchParams(query);
  const out: Partial<ShareState> = {};

  out.mode = MODES.find((m) => m === params.get('m')) ?? 'swatch';

  const t = asHex(params.get('t'));
  if (t) out.targetHex = t;

  const ams = params.get('ams');
  if (ams) {
    const slots = ams.split(',', 4).map((s) => asId(s));
    while (slots.length < 4) slots.push(null);
    out.amsSlots = slots;
  }

  const base = params.get('base');
  if (base !== null) out.baseFilamentId = asId(base);

  out.baseThickness = between(params.get('bt'), 0, 10);

  const ls = parseFloat(params.get('ls') ?? '');
  if (NOZZLES.some((n) => layerSteps(n).includes(ls))) out.layerStep = ls;

  const cl = between(params.get('cl'), 1, 99);
  if (cl !== undefined) out.colorLayers = Math.round(cl);

  // old links don't have these, new keys must stay optional
  out.backlit = params.get('v') === 't';
  out.lamp = asHex(params.get('il'));
  out.faceDown = params.get('f') === '1';
  out.whiteCap = between(params.get('wt'), 0.01, 3) ?? null;
  out.reliefMm = between(params.get('rl'), 0, RELIEF_MAX_MM);
  out.darkSurface = params.get('sf') === 'd';
  out.model = params.get('mo') === 'bl' ? 'beerLambert' : 'kubelkaMunk';
  out.layers = parseLayers(params.get('ml'), out.amsSlots ?? [], out.baseFilamentId ?? null);
  out.spools = parseSpools(params.get('sp'));

  return out;
}

export function encodeShareState(s: ShareState): string {
  const query = buildQuery(s);
  const compressed = LZString.compressToEncodedURIComponent(query);
  return `${V2}~${compressed}`;
}

export function decodeShareState(hash: string): Partial<ShareState> | null {
  const clean = hash.replace(/^#/, '');
  if (clean.length > MAX_PAYLOAD) return null;

  if (clean.startsWith(`${V2}~`)) {
    let query: string | null;
    try {
      // lz-string throws on some bad input
      query = LZString.decompressFromEncodedURIComponent(clean.slice(V2.length + 1));
    } catch {
      return null;
    }
    if (!query || query.length > MAX_QUERY) return null;
    return parseQuery(query);
  }

  if (clean.startsWith(`${V1}?`)) {
    return parseQuery(clean.slice(V1.length + 1));
  }

  return null;
}

export function buildShareUrl(s: ShareState): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#${encodeShareState(s)}`;
}

const isShipped = (f: Filament) => {
  const shipped = DEFAULT_FILAMENTS.find((d) => d.id === f.id);
  return shipped !== undefined && spoolData(shipped) === spoolData(f);
};

export function shareStateOf(s: AppState): ShareState {
  const { settings } = s;
  const used = [...new Set([...s.amsSlots, s.baseFilamentId])].flatMap((id) => (id && s.filamentMap.get(id)) || []);
  const lamp = settings.illuminant ? rgbToHex(settings.illuminant) : '#ffffff';
  return {
    mode: s.mode,
    targetHex: s.targetHex,
    amsSlots: s.amsSlots,
    baseFilamentId: s.baseFilamentId,
    baseThickness: s.baseThickness,
    layerStep: settings.layerStep,
    colorLayers: settings.colorLayers ?? DEFAULT_COLOR_LAYERS,
    backlit: settings.viewingMode === 'transmissive',
    lamp: lamp === '#ffffff' ? null : lamp,
    faceDown: settings.printFlipped === true,
    whiteCap: settings.addWhiteTop ? (settings.whiteTopThickness ?? 0.4) : null,
    reliefMm: settings.reliefMm ?? 0,
    darkSurface: settings.base.g <= 0.5,
    model: settings.model ?? 'beerLambert',
    layers: s.mode === 'swatch' ? s.manualLayers : null,
    spools: used.filter((f) => !isShipped(f)),
  };
}

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

export interface OpenedLink {
  added: number;
  missing: number;
  undo: () => void;
}

export function applyShareState(link: Partial<ShareState>): OpenedLink {
  const store = useAppStore.getState;
  const s = store();
  const before = {
    mode: s.mode,
    looks: s.looks,
    settings: s.settings,
    baseThickness: s.baseThickness,
    targetHex: s.targetHex,
    targetColor: s.targetColor,
    amsSlots: s.amsSlots,
    baseFilamentId: s.baseFilamentId,
    manualLayers: s.manualLayers,
  };
  const joined = new Set<string>();
  const opened: OpenedLink = {
    added: 0,
    missing: 0,
    undo: () =>
      useAppStore.setState((now) => {
        const filaments = now.filaments.filter((f) => !joined.has(f.id));
        return { ...before, filaments, filamentMap: new Map(filaments.map((f) => [f.id, f])) };
      }),
  };

  const carried = new Map((link.spools ?? []).map((f) => [f.id, f]));
  const placed = new Map<string, string | null>();
  const add = (f: Filament) => {
    store().addFilament(f);
    joined.add(f.id);
    opened.added++;
    return f.id;
  };
  const place = (id: string): string | null => {
    const { filaments, filamentMap, lang } = store();
    const spool = carried.get(id);
    if (spool) {
      const data = spoolData(spool);
      // the sender's id may be a different spool here
      const stem = `link-${hash(spool.name + data)}`;
      const mine = filaments.find(
        (f) => spoolData(f) === data && (f.id === id || f.id === stem || f.name === spool.name),
      );
      if (mine) return mine.id;
      let free = stem;
      for (let n = 2; filamentMap.has(free); n++) free = `${stem}-${n}`;
      return add({ ...spool, id: free });
    }
    if (filamentMap.has(id)) return id;
    const shipped = DEFAULT_FILAMENTS.find((d) => d.id === id);
    if (shipped) return add(localizeSpools([shipped], lang)[0]);
    opened.missing++;
    return null;
  };
  const local = (id: string | null): string | null => {
    if (!id) return null;
    if (!placed.has(id)) placed.set(id, place(id));
    return placed.get(id) ?? null;
  };

  store().setMode(link.mode ?? 'swatch');
  const look: Partial<PrintSettings> = {
    viewingMode: link.backlit ? 'transmissive' : 'reflective',
    printFlipped: link.faceDown === true,
    addWhiteTop: link.whiteCap != null,
    base: link.darkSurface ? SURFACES.dark : SURFACES.light,
    model: link.model ?? 'kubelkaMunk',
  };
  if (link.layerStep !== undefined) {
    look.layerStep = nearest(layerSteps(store().settings.nozzle), link.layerStep);
  }
  if (link.colorLayers !== undefined) look.colorLayers = link.colorLayers;
  if (link.backlit) look.illuminant = link.lamp ? hexToRgb(link.lamp) : WHITE;
  if (link.whiteCap != null) look.whiteTopThickness = link.whiteCap;
  if (link.reliefMm !== undefined) look.reliefMm = link.reliefMm;
  store().setSettings(look);

  if (link.targetHex) store().setTargetHex(link.targetHex);
  link.amsSlots?.forEach((id, i) => store().setSlot(i, local(id)));
  if (link.baseFilamentId !== undefined) store().setBaseFilament(local(link.baseFilamentId));
  // after setSettings, layer height and flip limit the base
  if (link.baseThickness !== undefined) store().setBaseThickness(link.baseThickness);

  if (link.layers && store().mode === 'swatch') {
    const { baseFilamentId, baseThickness, settings } = store();
    const layers = link.layers.map((l, i) => {
      const filamentId = local(l.filamentId);
      return filamentId && { filamentId, thickness: i === 0 && filamentId === baseFilamentId ? baseThickness : l.thickness };
    });
    const column = { baseFilamentId, printFlipped: settings.printFlipped };
    if (layers.every((l): l is Layer => !!l) && columnOnGrid(layers, column, settings.layerStep, settings.nozzle)) {
      store().setManualLayers(layers);
    }
  }
  return opened;
}

export function openShareLink(): boolean {
  const decoded = window.location.hash ? decodeShareState(window.location.hash) : null;
  if (!decoded) return false;
  // or a reload would undo later changes
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  const { added, missing, undo } = applyShareState(decoded);
  const lang = useAppStore.getState().lang;
  const lines = [translate(lang, 'share.opened')];
  if (added > 0) lines.push(fill(translate(lang, 'share.added'), { n: added }));
  if (missing > 0) lines.push(fill(translate(lang, 'share.missing'), { n: missing }));
  toast(lines.join('\n'), {
    variant: missing > 0 ? 'warn' : 'info',
    action: { label: translate(lang, 'share.undo'), run: undo },
  });
  return true;
}

export function useShareUrlOnMount() {
  useEffect(() => {
    openShareLink();
    window.addEventListener('hashchange', openShareLink);
    return () => window.removeEventListener('hashchange', openShareLink);
  }, []);
}

export async function copyShareUrl(): Promise<boolean> {
  const url = buildShareUrl(shareStateOf(useAppStore.getState()));
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = url;
    document.body.appendChild(ta);
    ta.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      document.body.removeChild(ta);
    }
  }
}
