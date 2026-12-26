import { lazy, Suspense, useId, useMemo, useState } from 'react';
import { AlertTriangle, Plus, X, Edit3, Library, ScanLine } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import type { Filament } from '../../lib/color/mixing';
import { spoolStatus } from '../../lib/filaments/status';
import { BASE_MAX_MM, baseOnGrid } from '../../store/defaults';
import { CornerButton } from '../ui/CornerButton';
import { Dialog } from '../ui/Dialog';
import { StatusPill } from '../Calibration/StatusPill';
import { toast } from '../Layout/Toast';
import { SpoolEditor } from './SpoolEditor';

const LibraryManager = lazy(() =>
  import('./LibraryManager').then((m) => ({ default: m.LibraryManager })),
);
const CalibrationDialog = lazy(() =>
  import('../Calibration/CalibrationDialog').then((m) => ({ default: m.CalibrationDialog })),
);

type Place = number | 'base';

export function AMSPanel() {
  const t = useT();
  const slots = useAppStore((s) => s.amsSlots);
  const filaments = useAppStore((s) => s.filaments);
  const setSlot = useAppStore((s) => s.setSlot);
  const baseId = useAppStore((s) => s.baseFilamentId);
  const setBase = useAppStore((s) => s.setBaseFilament);
  const baseThickness = useAppStore((s) => s.baseThickness);
  const setBaseThickness = useAppStore((s) => s.setBaseThickness);
  const settings = useAppStore((s) => s.settings);

  const [pickerFor, setPickerFor] = useState<Place | null>(null);
  const [editFor, setEditFor] = useState<string | null>(null);
  const [library, setLibrary] = useState<{ addTo?: Place } | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const baseSliderId = useId();

  const map = useMemo(() => {
    const m = new Map<string, Filament>();
    for (const f of filaments) m.set(f.id, f);
    return m;
  }, [filaments]);

  const baseFilament = baseId ? map.get(baseId) : undefined;
  const baseOutsideAms = !!baseFilament && !slots.includes(baseFilament.id);
  const freeSlot = slots.findIndex((s) => !s);
  const baseTargetSlot = freeSlot >= 0 ? freeSlot : slots.length - 1;
  const editing = editFor ? map.get(editFor) : undefined;
  const load = (place: Place, id: string | null) => (place === 'base' ? setBase(id) : setSlot(place, id));
  const clearSlot = (i: number) => {
    const { amsSlots, manualLayers, targetHex } = useAppStore.getState();
    const id = amsSlots[i];
    setSlot(i, null);
    toast(t('ams.cleared').replace('{n}', String(i + 1)), {
      action: {
        label: t('ams.undo'),
        run: () =>
          useAppStore.setState((s) => ({
            amsSlots: s.amsSlots.map((x, j) => (j === i && id && s.filamentMap.has(id) ? id : x)),
            manualLayers: s.manualLayers ?? (s.targetHex === targetHex ? manualLayers : null),
          })),
      },
    });
  };
  const headerButton =
    'text-[11px] text-ink-300 hover:text-white inline-flex items-center gap-1 rounded-md bg-white/5 hover:bg-white/10 px-2 py-1 transition';

  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
        <h2 className="h-section">{t('ams.header')}</h2>
        <div className="flex items-center gap-1.5">
          <button type="button" className={headerButton} onClick={() => setCalibrating(true)}>
            <ScanLine className="h-3 w-3" />
            {t('cal.open')}
          </button>
          <button type="button" className={headerButton} onClick={() => setLibrary({})}>
            <Library className="h-3 w-3" />
            {t('ams.library')}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-3">
        {slots.map((id, i) => {
          const f = id ? map.get(id) : null;
          const n = String(i + 1);
          const status = f ? spoolStatus(f) : null;
          return (
            <div key={i} className="relative">
              <button
                type="button"
                // a double click on the X ends up here
                onClick={(e) => e.detail < 2 && setPickerFor(i)}
                className="group w-full aspect-square rounded-xl ring-1 ring-white/10 hover:ring-white/30 transition relative overflow-hidden"
                style={{ background: f ? f.hex : 'transparent' }}
                aria-label={`${t('ams.slot').replace('{n}', n)}: ${f ? f.name : t('ams.slotEmpty')}`}
              >
                {!f && (
                  <span className="absolute inset-0 flex items-center justify-center text-ink-400">
                    <Plus className="h-5 w-5" />
                  </span>
                )}
                {f && status && (
                  <>
                    <span className="absolute top-1 left-1 min-w-[16px] rounded bg-black/70 px-1 text-[11px] leading-4 font-bold num on-swatch">
                      {n}
                    </span>
                    <span className="absolute bottom-0 inset-x-0 bg-black/70 py-0.5 text-[11px] leading-4 tracking-tight text-center whitespace-nowrap on-swatch">
                      {t(`cal.tile.${status}`)}
                    </span>
                  </>
                )}
              </button>
              {f && (
                <CornerButton label={t('ams.clearSlot').replace('{n}', n)} onClick={() => clearSlot(i)}>
                  <X className="h-3 w-3" />
                </CornerButton>
              )}
              {f && (
                <CornerButton
                  at="-bottom-1.5"
                  label={`${t('ams.editor.title')}: ${f.name}`}
                  tip={t('ams.editor.title')}
                  onClick={() => setEditFor(f.id)}
                >
                  <Edit3 className="h-2.5 w-2.5" />
                </CornerButton>
              )}
            </div>
          );
        })}
      </div>

      <div className="h-px bg-white/5 my-5" />

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-ink-300">{t('ams.base')}</span>
          <button
            type="button"
            onClick={() => setPickerFor('base')}
            className="flex items-center gap-2 min-w-0 rounded-lg bg-white/5 hover:bg-white/10 px-2 py-1 ring-1 ring-white/5 transition"
          >
            {baseFilament ? (
              <>
                <span
                  className="h-4 w-4 rounded ring-1 ring-white/10 shrink-0"
                  style={{ background: baseFilament.hex }}
                />
                <span className="text-xs truncate">{baseFilament.name}</span>
              </>
            ) : (
              <span className="text-xs text-ink-400">{t('ams.noBase')}</span>
            )}
          </button>
        </div>
        {baseOutsideAms && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-500/10 ring-1 ring-amber-400/30 px-2.5 py-2">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-300 shrink-0" />
            <span className="flex-1 min-w-[10rem] text-[11px] text-amber-300">
              {t(freeSlot >= 0 ? 'ams.baseOutsideAmsFree' : 'ams.baseOutsideAms')}
            </span>
            <button
              type="button"
              className="btn !py-1 !px-2 !text-[11px] shrink-0"
              onClick={() => setSlot(baseTargetSlot, baseFilament.id)}
            >
              {t('ams.putBaseInSlot').replace('{n}', String(baseTargetSlot + 1))}
            </button>
          </div>
        )}
        {baseFilament && (
          <div className="flex items-center gap-2">
            <label htmlFor={baseSliderId} className="text-xs text-ink-300 shrink-0">
              {t('ams.thickness')}
            </label>
            <input
              id={baseSliderId}
              type="range"
              min={baseOnGrid(0, settings)}
              max={baseOnGrid(BASE_MAX_MM, settings)}
              step={settings.layerStep}
              value={baseThickness}
              onChange={(e) => setBaseThickness(parseFloat(e.target.value))}
              className="flex-1 min-w-0 accent-accent-c"
            />
            <span className="text-xs num whitespace-nowrap text-right">
              {baseThickness.toFixed(2)} mm
            </span>
          </div>
        )}
      </div>

      {pickerFor !== null && (
        <FilamentPicker
          label={
            pickerFor === 'base'
              ? t('ams.picker.base')
              : t('ams.picker.slot').replace('{n}', String(pickerFor + 1))
          }
          onClose={() => setPickerFor(null)}
          none={t(pickerFor === 'base' ? 'ams.noBase' : 'ams.picker.empty')}
          onPick={(id) => {
            load(pickerFor, id);
            setPickerFor(null);
          }}
          onAdd={() => {
            setLibrary({ addTo: pickerFor });
            setPickerFor(null);
          }}
        />
      )}

      {editing && (
        <SpoolEditor
          filament={editing}
          onClose={() => setEditFor(null)}
          onCalibrate={() => {
            setEditFor(null);
            setCalibrating(true);
          }}
        />
      )}

      {library && (
        <Suspense fallback={null}>
          <LibraryManager
            onClose={() => setLibrary(null)}
            onAdded={
              library.addTo === undefined
                ? undefined
                : (id) => {
                    load(library.addTo!, id);
                    setLibrary(null);
                  }
            }
          />
        </Suspense>
      )}

      {calibrating && (
        <Suspense fallback={null}>
          <CalibrationDialog onClose={() => setCalibrating(false)} />
        </Suspense>
      )}
    </div>
  );
}

function FilamentPicker({
  label,
  onPick,
  onAdd,
  onClose,
  none,
}: {
  label: string;
  onPick: (id: string | null) => void;
  onAdd: () => void;
  onClose: () => void;
  none: string;
}) {
  const t = useT();
  const filaments = useAppStore((s) => s.filaments);
  const [q, setQ] = useState('');
  const filtered = filaments.filter(
    (f) =>
      f.name.toLowerCase().includes(q.toLowerCase()) ||
      f.brand.toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <Dialog label={label} onClose={onClose} className="p-0 w-full max-w-[420px] max-h-[max(18rem,70dvh)] flex flex-col overflow-hidden">
      <div className="p-4 border-b border-white/5 flex items-center gap-2">
        <input
          data-autofocus
          className="input flex-1 min-w-0"
          placeholder={t('library.search')}
          aria-label={t('library.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button
          type="button"
          className="h-8 w-8 shrink-0 rounded-lg hover:bg-white/10 flex items-center justify-center text-ink-300 hover:text-white transition"
          onClick={onClose}
          aria-label={t('common.close')}
          title={t('common.close')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto scrollbar-thin p-2 space-y-1">
        {!q && (
          <button
            type="button"
            className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/5 transition flex items-center gap-3"
            onClick={() => onPick(null)}
          >
            <span className="h-6 w-6 rounded ring-1 ring-white/10 bg-ink-900 flex items-center justify-center">
              <X className="h-3 w-3 text-ink-400" />
            </span>
            <span className="text-sm text-ink-300">{none}</span>
          </button>
        )}
        {filtered.map((f) => (
          <button
            key={f.id}
            type="button"
            className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/5 transition flex items-center gap-3"
            onClick={() => onPick(f.id)}
          >
            <span className="h-6 w-6 rounded ring-1 ring-white/10 shrink-0" style={{ background: f.hex }} />
            <div className="flex-1 min-w-0">
              <div className="text-sm truncate">{f.name}</div>
              <div className="text-[11px] text-ink-400 truncate">{f.brand}</div>
            </div>
            {f.km ? (
              <StatusPill filament={f} />
            ) : (
              <span className="text-[11px] num text-ink-300 whitespace-nowrap">TD {f.td.toFixed(2)}</span>
            )}
          </button>
        ))}
      </div>
      <div className="p-2 border-t border-white/5">
        <button
          type="button"
          className="w-full px-3 py-2 rounded-lg hover:bg-white/5 transition flex items-center gap-3 text-sm text-ink-200 hover:text-white"
          onClick={onAdd}
        >
          <span className="h-6 w-6 rounded ring-1 ring-white/10 flex items-center justify-center shrink-0">
            <Plus className="h-3.5 w-3.5" />
          </span>
          {t('library.new')}
        </button>
      </div>
    </Dialog>
  );
}
