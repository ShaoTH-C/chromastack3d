import { useMemo, useRef, useState } from 'react';
import { Plus, X, Edit3, Trash2, Search, Library, Check, RotateCcw, Download, Upload } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { hexToRgb, parseHex } from '../../lib/color/conversion';
import type { Filament } from '../../lib/color/mixing';
import { BAMBU_COLORS, typicalTd, type BambuLine } from '../../lib/filaments/bambuColors';
import { bambuSpool } from '../../lib/filaments/defaults';
import { colorFamily, FAMILIES, type Family } from '../../lib/filaments/family';
import { builtIn, resetPatch } from '../../lib/filaments/status';
import { touchScreen } from '../../hooks/useDialogFocus';
import { StatusPill } from '../Calibration/StatusPill';
import { toast } from '../Layout/Toast';
import { Choice } from '../ui/controls';
import { fill } from '../Export/planView';
import { Dialog } from '../ui/Dialog';
import { exportBackup, importFile } from './backupActions';
import { SpoolEditor, TD_SLIDER_MAX } from './SpoolEditor';

interface Props {
  onClose: () => void;
  onAdded?: (id: string) => void;
}

type TdTier = 'opaque' | 'semi' | 'translucent';

const TIERS: TdTier[] = ['opaque', 'semi', 'translucent'];
const FILTERS_FROM = 12;

function tdTier(td: number): TdTier {
  if (td < 1.5) return 'opaque';
  if (td <= 3) return 'semi';
  return 'translucent';
}

interface Draft {
  name: string;
  brand: string;
  hex: string;
  td: number;
}

const EMPTY_DRAFT: Draft = {
  name: '',
  brand: '',
  hex: '#888888',
  td: typicalTd('#888888'),
};

const iconButton =
  'h-7 w-7 rounded-md hover:bg-white/10 text-ink-300 hover:text-white flex items-center justify-center transition';

export function LibraryManager({ onClose, onAdded }: Props) {
  const t = useT();
  const filaments = useAppStore((s) => s.filaments);

  const [query, setQuery] = useState('');
  const [brandFilter, setBrandFilter] = useState<string | null>(null);
  const [familyFilter, setFamilyFilter] = useState<Family | null>(null);
  const [tierFilter, setTierFilter] = useState<TdTier | null>(null);

  const [creating, setCreating] = useState(!!onAdded);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [tdMoved, setTdMoved] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const brands = useMemo(() => [...new Set(filaments.map((f) => f.brand))].sort(), [filaments]);
  const manyBrands = brands.length > 1;
  const manySpools = filaments.length >= FILTERS_FROM;
  const brand = manyBrands && brandFilter !== null && brands.includes(brandFilter) ? brandFilter : null;
  const family = manySpools ? familyFilter : null;
  const tier = manySpools ? tierFilter : null;
  const filtering = !!(query || brand || family || tier);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return filaments.filter(
      (f) =>
        (!q || f.name.toLowerCase().includes(q) || f.brand.toLowerCase().includes(q)) &&
        (brand === null || f.brand === brand) &&
        (family === null || colorFamily(f.hex) === family) &&
        (tier === null || tdTier(f.td) === tier),
    );
  }, [filaments, query, brand, family, tier]);

  const editing = editingId ? filaments.find((f) => f.id === editingId) : undefined;

  const add = (f: Filament) => {
    useAppStore.getState().addFilament(f);
    onAdded?.(f.id);
  };

  const openCreate = () => {
    setCreating(true);
    scroller.current?.scrollTo({ top: 0 });
  };

  const closeCreate = () => {
    setCreating(false);
    setTdMoved(false);
    setDraft(EMPTY_DRAFT);
  };

  const commitCreate = () => {
    const hex = parseHex(draft.hex);
    if (!hex) return;
    closeCreate();
    add({
      id: `user_${Date.now().toString(36)}`,
      name: draft.name.trim() || t('library.unnamed'),
      brand: draft.brand.trim() || t('library.custom'),
      hex,
      td: draft.td,
      color: hexToRgb(hex),
    });
  };

  const requestDelete = (f: Filament) => {
    if (!window.confirm(t('library.deleteConfirm').replace('{name}', f.name))) return;
    useAppStore.getState().removeFilament(f.id);
  };

  const takeBack = (f: Filament) => {
    const patch = resetPatch(f);
    if (!patch) return;
    const { updateFilament } = useAppStore.getState();
    const { hex, td, km, calibratedAt } = f;
    updateFilament(f.id, patch);
    toast(t(builtIn(f.id) ? 'library.reset.done' : 'library.reset.cleared'), {
      action: { label: t('ams.undo'), run: () => updateFilament(f.id, { hex, td, km, calibratedAt }) },
    });
  };

  const resetFilters = () => {
    setQuery('');
    setBrandFilter(null);
    setFamilyFilter(null);
    setTierFilter(null);
  };

  const runExport = async () => {
    setExporting(true);
    try {
      await exportBackup();
    } catch {
      toast(t('library.export.failed'), { variant: 'error' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dialog
      label={t('library.title')}
      onClose={onClose}
      className="p-0 w-[860px] max-w-full max-h-[max(30rem,calc(100dvh-2rem))] sm:max-h-[max(30rem,88dvh)] flex flex-col"
    >
      <div className="px-4 sm:px-5 py-4 border-b border-white/5 flex flex-wrap items-center gap-2 whitespace-nowrap">
        <div className="flex items-center gap-2">
          <Library className="hidden sm:block h-4 w-4 text-accent-c" />
          <h2 className="text-sm font-semibold tracking-wide">{t('library.title')}</h2>
          <span className="pill">{fill(t('library.count'), { n: filaments.length })}</span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            className={creating ? 'btn !py-1.5 !text-xs' : 'btn-primary !py-1.5 !text-xs'}
            aria-expanded={creating}
            onClick={creating ? closeCreate : openCreate}
          >
            <Plus className="h-3.5 w-3.5" />
            {t('library.new')}
          </button>
          <button
            type="button"
            className={iconButton}
            onClick={onClose}
            title={t('common.close')}
            aria-label={t('common.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="px-4 sm:px-5 py-3 border-b border-white/5 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-400 pointer-events-none" />
          <input
            className="input w-full !pl-8"
            placeholder={t('library.search')}
            aria-label={t('library.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {manyBrands && (
          <select
            className="input !py-1.5 !text-xs max-w-[10rem]"
            aria-label={t('library.brand')}
            value={brand ?? ''}
            onChange={(e) => setBrandFilter(e.target.value || null)}
          >
            <option value="">{t('library.allBrands')}</option>
            {brands.filter(Boolean).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        )}
        {manySpools && (
          <>
            <Chips
              label={t('library.family')}
              all={t('library.all')}
              value={familyFilter}
              options={FAMILIES.map((f) => ({ value: f, text: t(`library.family.${f}`) }))}
              onChange={setFamilyFilter}
            />
            <Chips
              label={t('library.tier')}
              all={t('library.all')}
              value={tierFilter}
              options={TIERS.map((x) => ({ value: x, text: t(`library.tier.${x}`) }))}
              onChange={setTierFilter}
            />
          </>
        )}
      </div>

      <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
        {creating && (
          <div className="px-4 sm:px-5 py-3 border-b border-white/5 bg-accent-c/[0.04]">
            <BambuColors onAdd={add} />
            <div className="label mb-2">{t('library.newTitle')}</div>
            <NewSpoolForm
              draft={draft}
              onChange={(d) => {
                const moved = tdMoved || d.td !== draft.td;
                const hex = parseHex(d.hex);
                setTdMoved(moved);
                setDraft(!moved && hex ? { ...d, td: typicalTd(hex) } : d);
              }}
              onCommit={commitCreate}
              onCancel={closeCreate}
            />
          </div>
        )}

        <div className="p-3">
          {filtered.length === 0 ? (
            <div className="h-32 flex flex-col items-center justify-center gap-3 text-xs text-ink-400">
              {t(filaments.length === 0 ? 'library.empty' : 'library.none')}
              {filtering && (
                <button type="button" className="btn !py-1 !px-2.5 !text-[11px]" onClick={resetFilters}>
                  {t('library.clearFilters')}
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {filtered.map((f) => (
                <div key={f.id} className="card-tight px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="h-9 w-9 rounded-lg ring-1 ring-white/10 shrink-0" style={{ background: f.hex }} />
                  <div className="flex-1 min-w-[7.5rem]">
                    <div className="text-sm text-ink-50 truncate" title={f.name}>
                      {f.name}
                    </div>
                    <div className="mt-0.5 text-[11px] text-ink-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <StatusPill filament={f} />
                      {f.brand && <span className="truncate max-w-[9rem]">{f.brand}</span>}
                      <span className="num">{f.hex.toUpperCase()}</span>
                      {!f.km && <span className="num">TD {f.td.toFixed(2)}</span>}
                    </div>
                  </div>
                  <div className="ml-auto flex items-center gap-1">
                    <SlotSelect filament={f} />
                    {resetPatch(f) && (
                      <button
                        type="button"
                        className={iconButton}
                        onClick={() => takeBack(f)}
                        title={t(builtIn(f.id) ? 'cal.resetLibrary' : 'cal.clear')}
                        aria-label={`${t(builtIn(f.id) ? 'cal.resetLibrary' : 'cal.clear')}: ${f.name}`}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      className={iconButton}
                      onClick={() => setEditingId(f.id)}
                      title={t('library.edit')}
                      aria-label={`${t('library.edit')}: ${f.name}`}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className="h-7 w-7 rounded-md hover:bg-rose-500/20 text-ink-300 hover:text-rose-300 flex items-center justify-center transition"
                      onClick={() => requestDelete(f)}
                      title={t('library.delete')}
                      aria-label={`${t('library.delete')}: ${f.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="px-4 sm:px-5 py-3 border-t border-white/5 flex flex-wrap items-center gap-2">
        <button type="button" className="btn !py-1.5 !px-2.5 !text-xs" onClick={runExport} disabled={exporting}>
          <Download className="h-3.5 w-3.5" />
          {t('library.export')}
        </button>
        <button
          type="button"
          className="btn !py-1.5 !px-2.5 !text-xs"
          onClick={() => fileInput.current?.click()}
          title={t('library.importTip')}
        >
          <Upload className="h-3.5 w-3.5" />
          {t('library.import')}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".json,.csv,.txt,application/json,text/csv,text/plain"
          className="hidden"
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importFile(file);
          }}
        />
        {filtered.length > 0 && filtered.length < filaments.length && (
          <span className="text-[11px] text-ink-400">
            {t('library.shown')
              .replace('{n}', String(filtered.length))
              .replace('{total}', String(filaments.length))}
          </span>
        )}
        {filtering && filtered.length > 0 && (
          <button
            type="button"
            className="hidden sm:block text-[11px] text-ink-300 hover:text-white underline underline-offset-2"
            onClick={resetFilters}
          >
            {t('library.clearFilters')}
          </button>
        )}
        <button type="button" className="btn !py-1.5 !text-xs ml-auto" onClick={onClose}>
          {t('library.done')}
        </button>
      </div>

      {editing && <SpoolEditor filament={editing} onClose={() => setEditingId(null)} />}
    </Dialog>
  );
}

function Chips<T extends string>({
  label,
  all,
  value,
  options,
  onChange,
}: {
  label: string;
  all: string;
  value: T | null;
  options: { value: T; text: string }[];
  onChange: (v: T | null) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex bg-ink-900/70 rounded-lg p-0.5 ring-1 ring-white/5 text-[11px]">
      {[{ value: null, text: all }, ...options].map((o) => (
        <button
          key={o.value ?? ''}
          type="button"
          aria-pressed={value === o.value}
          className={`px-2 py-1 rounded-md whitespace-nowrap transition ${
            value === o.value ? 'bg-white/10 text-white' : 'text-ink-300 hover:text-white'
          }`}
          onClick={() => onChange(o.value)}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}

function SlotSelect({ filament }: { filament: Filament }) {
  const t = useT();
  const slots = useAppStore((s) => s.amsSlots);
  const byId = useAppStore((s) => s.filamentMap);
  const at = slots.indexOf(filament.id);
  const put = (value: string) => {
    const { setSlot } = useAppStore.getState();
    if (value === 'out') {
      if (at >= 0) setSlot(at, null);
      return;
    }
    const to = Number(value);
    if (at >= 0) setSlot(at, slots[to]);
    setSlot(to, filament.id);
  };
  return (
    <select
      className="input !py-1 !pl-2 !pr-1 !text-[11px] max-w-[7rem]"
      aria-label={`${t('library.slot')}: ${filament.name}`}
      value={at >= 0 ? String(at) : ''}
      onChange={(e) => put(e.target.value)}
    >
      {at < 0 && (
        <option value="" disabled>
          {t('library.slot')}
        </option>
      )}
      {slots.map((id, i) => {
        const other = id && id !== filament.id ? byId.get(id) : undefined;
        return (
          <option key={i} value={i}>
            {t('ams.slot').replace('{n}', String(i + 1)) + (other ? ` · ${other.name}` : '')}
          </option>
        );
      })}
      {at >= 0 && <option value="out">{t('library.slotOut')}</option>}
    </select>
  );
}

const LINES = (Object.keys(BAMBU_COLORS) as BambuLine[]).map((v) => ({ value: v, text: v }));

function BambuColors({ onAdd }: { onAdd: (f: Filament) => void }) {
  const t = useT();
  const lang = useAppStore((s) => s.lang);
  const filaments = useAppStore((s) => s.filaments);
  const [line, setLine] = useState<BambuLine>('PLA Basic');
  const have = new Set(filaments.map((f) => f.id));
  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-2">
        <span className="label">{t('library.bambu')}</span>
        <Choice label={t('library.bambu')} hideLabel value={line} options={LINES} onChange={setLine} />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 max-h-44 overflow-y-auto scrollbar-thin">
        {BAMBU_COLORS[line].map((color) => {
          const [code, hex, en, zh] = color;
          const spool = bambuSpool(line, color, lang);
          const added = have.has(spool.id);
          return (
            <button
              key={code}
              type="button"
              disabled={added}
              onClick={() => onAdd(spool)}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-white/10 disabled:hover:bg-transparent disabled:text-[color:var(--text-muted)]"
            >
              <span className="h-5 w-5 rounded-md ring-1 ring-white/20 shrink-0" style={{ background: hex }} />
              <span className="truncate min-w-0 flex-1">{lang === 'zh' ? zh : en}</span>
              {added ? <Check className="h-3.5 w-3.5 shrink-0" /> : <span className="num text-[11px] text-ink-400">{code}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function NewSpoolForm({
  draft,
  onChange,
  onCommit,
  onCancel,
}: {
  draft: Draft;
  onChange: (d: Draft) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const hex = parseHex(draft.hex);
  return (
    <form
      className="grid grid-cols-12 gap-2 items-end"
      onSubmit={(e) => {
        e.preventDefault();
        onCommit();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        // or Escape closes the library too
        e.preventDefault();
        onCancel();
      }}
    >
      <label className="col-span-12 sm:col-span-4">
        <span className="label block mb-1">{t('ams.editor.name')}</span>
        <input
          autoFocus={!touchScreen()}
          className="input w-full !py-1.5 !text-xs"
          value={draft.name}
          placeholder="PLA Basic Cyan"
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
      </label>
      <label className="col-span-7 sm:col-span-3">
        <span className="label block mb-1">{t('library.brand')}</span>
        <input
          className="input w-full !py-1.5 !text-xs"
          value={draft.brand}
          placeholder="Bambu Lab"
          onChange={(e) => onChange({ ...draft, brand: e.target.value })}
        />
      </label>
      <div className="col-span-5 sm:col-span-2">
        <div className="label mb-1">{t('library.color')}</div>
        <div className="flex gap-1">
          <input
            type="color"
            value={hex ?? '#888888'}
            onChange={(e) => onChange({ ...draft, hex: e.target.value })}
            className="h-8 w-9 rounded-lg bg-transparent border border-white/10 cursor-pointer shrink-0"
            aria-label={t('library.color')}
          />
          <input
            className={`input !py-1.5 !px-2 !text-xs num min-w-0 flex-1 ${hex ? '' : '!border-rose-400/70'}`}
            value={draft.hex}
            onChange={(e) => onChange({ ...draft, hex: e.target.value })}
            aria-label="HEX"
            aria-invalid={!hex}
            spellCheck={false}
            autoCapitalize="off"
          />
        </div>
      </div>
      <label className="col-span-8 sm:col-span-2">
        <span className="label block mb-1">
          TD <span className="num">{draft.td.toFixed(2)}</span>
        </span>
        <input
          type="range"
          min={0.1}
          max={TD_SLIDER_MAX}
          step={0.05}
          value={draft.td}
          onChange={(e) => onChange({ ...draft, td: parseFloat(e.target.value) })}
          className="w-full accent-accent-c"
        />
      </label>
      <div className="col-span-4 sm:col-span-1 flex gap-1 justify-end">
        <button
          type="submit"
          disabled={!hex}
          className="h-8 w-8 rounded-md bg-accent-c/20 hover:bg-accent-c/30 text-accent-c flex items-center justify-center transition disabled:opacity-40 disabled:cursor-not-allowed"
          title={t('library.add')}
          aria-label={t('library.add')}
        >
          <Check className="h-4 w-4" />
        </button>
        <button
          type="button"
          className="h-8 w-8 rounded-md hover:bg-white/10 text-ink-300 hover:text-white flex items-center justify-center transition"
          onClick={onCancel}
          title={t('common.cancel')}
          aria-label={t('common.cancel')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}

export default LibraryManager;
