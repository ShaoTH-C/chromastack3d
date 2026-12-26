import { useId, useMemo, useState } from 'react';
import { Check, Loader2, Sparkles, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Dialog } from '../ui/Dialog';
import { applyPick, usePalettePick, type PickOutcome } from '../../hooks/usePalettePick';
import { useT } from '../../i18n';
import { fill } from '../Export/planView';
import { toast } from '../Layout/Toast';
import { judgePick } from '../../lib/optimizer/autoPickGain';
import type { BatchSolveResult, PaletteBin } from '../../lib/image/contract';
import type { Filament } from '../../lib/color/mixing';

export function AutoPickButton({
  bins,
  className = 'btn !py-1.5 !text-[11px]',
}: {
  bins: PaletteBin[];
  className?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        <Sparkles className="h-3.5 w-3.5 text-accent-c" />
        {t('autopick.button')}
      </button>
      {open && <AutoPickDialog bins={bins} onClose={() => setOpen(false)} />}
    </>
  );
}

export function AutoPickDialog({ bins, onClose }: { bins: PaletteBin[]; onClose: () => void }) {
  const t = useT();
  const filaments = useAppStore((s) => s.filaments);
  const baseFilamentId = useAppStore((s) => s.baseFilamentId);
  const missing = useAppStore((s) => s.missingFilaments);
  const setMissing = useAppStore((s) => s.setMissingFilaments);
  const titleId = useId();

  const byId = useMemo(() => new Map(filaments.map((f) => [f.id, f])), [filaments]);
  const base = baseFilamentId ? byId.get(baseFilamentId) : undefined;
  const { outcome, error, pickFrom, fresh } = usePalettePick(bins);
  const stale = !fresh && error === null && pickFrom.length >= 2;
  const verdict = outcome && judgePick(outcome.current, outcome.best);
  const better = verdict === 'better';

  function toggle(id: string) {
    setMissing(missing.includes(id) ? missing.filter((x) => x !== id) : [...missing, id]);
  }

  function apply() {
    if (!outcome || !fresh) return;
    applyPick(outcome, bins);
    const { current, best } = outcome;
    toast(
      current
        ? fill(t('autopick.applied'), { from: current.meanDeltaE.toFixed(1), to: best.meanDeltaE.toFixed(1) })
        : t('autopick.loaded'),
      { variant: 'success' },
    );
    onClose();
  }

  return (
    <Dialog labelledBy={titleId} onClose={onClose} className="p-0 w-full max-w-md max-h-[max(28rem,90dvh)] flex flex-col">
      <div className="flex items-center gap-2 px-4 pt-4 pb-2">
        <Sparkles className="h-4 w-4 text-accent-c" />
        <h3 id={titleId} className="text-sm font-semibold">
          {t('autopick.title')}
        </h3>
        <button
          type="button"
          className="ml-auto text-ink-400 hover:text-white"
          onClick={onClose}
          aria-label={t('autopick.close')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex items-center gap-2 px-4 mb-2">
        <button className="btn !py-1 !px-2 !text-[11px]" onClick={() => setMissing([])}>
          {t('autopick.all')}
        </button>
        <button
          className="btn !py-1 !px-2 !text-[11px]"
          onClick={() => setMissing(filaments.map((f) => f.id))}
        >
          {t('autopick.none')}
        </button>
        <span className="ml-auto text-[11px] text-ink-400">
          {t('autopick.selected')}{' '}
          <span className="num">
            {pickFrom.length} / {filaments.length}
          </span>
        </span>
      </div>

      <div className="flex-1 min-h-[9rem] overflow-y-auto scrollbar-thin px-3 pb-2 space-y-1">
        {filaments.map((f) => {
          const isBase = f === base;
          const on = isBase || !missing.includes(f.id);
          return (
            <label
              key={f.id}
              className={`flex items-center gap-2 px-2 py-1.5 rounded-md border transition-colors ${
                isBase ? '' : 'cursor-pointer'
              } ${on ? 'bg-white/5 border-white/10' : 'border-white/5 hover:border-white/10'}`}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={() => toggle(f.id)}
                disabled={isBase}
                className="accent-accent-c"
              />
              <span
                className="h-5 w-5 rounded ring-1 ring-white/10 shrink-0"
                style={{ background: f.hex }}
              />
              <span className="text-xs flex-1 truncate">
                {f.name}
                <span className="text-ink-400 ml-1">{f.brand}</span>
              </span>
              {isBase && <span className="text-[11px] text-ink-300">{t('autopick.baseTag')}</span>}
            </label>
          );
        })}
      </div>

      <div className="relative border-t border-white/5 px-4 py-3 min-h-[6.5rem]" aria-live="polite" aria-busy={stale}>
        {stale && <Loader2 className="absolute right-4 bottom-3 h-3.5 w-3.5 animate-spin text-ink-400" />}
        {error !== null ? (
          <p className="text-[11px] text-rose-400">
            {t('autopick.failed')}
            {error && `: ${error}`}
          </p>
        ) : pickFrom.length < 2 ? (
          <p className="text-[11px] text-ink-300">{t('autopick.needCandidate')}</p>
        ) : (
          outcome &&
          verdict && (
            <div className={`space-y-2 transition-opacity ${stale ? 'opacity-50' : ''}`}>
              <PaletteRow label={t('autopick.current')} result={outcome.current} byId={byId} />
              <PaletteRow label={t('autopick.best')} result={outcome.best} byId={byId} strong={better} />
              <p className={`text-[11px] ${better ? 'text-emerald-300' : 'text-ink-300'}`}>
                {verdictText(t(`autopick.${verdict}`), outcome)}
              </p>
            </div>
          )
        )}
      </div>

      <div className="px-4 py-3 border-t border-white/5 flex justify-end gap-2 whitespace-nowrap">
        <button className="btn !py-1.5" onClick={onClose}>
          {t(verdict === 'keep' ? 'autopick.close' : 'autopick.keepCurrent')}
        </button>
        {verdict !== 'keep' && (
          <button
            className={`${better ? 'btn-primary' : 'btn'} !py-1.5`}
            onClick={apply}
            disabled={!outcome || !fresh || error !== null || pickFrom.length < 2}
          >
            <Check className="h-3.5 w-3.5" />
            {t('autopick.apply')}
          </button>
        )}
      </div>
    </Dialog>
  );
}

function PaletteRow({
  label,
  result,
  byId,
  strong = false,
}: {
  label: string;
  result: BatchSolveResult | null;
  byId: Map<string, Filament>;
  strong?: boolean;
}) {
  const t = useT();
  const slots = result?.amsSlots ?? [null, null, null, null];
  return (
    <div className="flex items-center gap-2 text-[11px] text-ink-400">
      <span className="w-20 shrink-0">{label}</span>
      <div className="flex gap-1">
        {slots.map((id, i) => {
          const f = id ? byId.get(id) : undefined;
          return (
            <span
              key={i}
              className={`h-4 w-4 rounded ${f ? 'ring-1 ring-white/10' : 'border border-dashed border-white/20'}`}
              style={f ? { background: f.hex } : undefined}
              title={f?.name}
            />
          );
        })}
      </div>
      <span className="ml-auto">
        {result ? (
          <>
            {t('autopick.meanDe')}{' '}
            <span className={`num ${strong ? 'text-white font-semibold' : 'text-ink-200'}`}>
              {result.meanDeltaE.toFixed(1)}
            </span>
          </>
        ) : (
          t('autopick.amsEmpty')
        )}
      </span>
    </div>
  );
}

function verdictText(text: string, { current, best }: PickOutcome): string {
  if (!current) return text;
  return fill(text, {
    d: (current.meanDeltaE - best.meanDeltaE).toFixed(1),
    from: current.maxDeltaE.toFixed(1),
    to: best.maxDeltaE.toFixed(1),
  });
}
