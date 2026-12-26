import { useMemo, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { useT } from '../../i18n';
import { rgbToHex } from '../../lib/color/conversion';
import type { Filament } from '../../lib/color/mixing';
import type { CardLayout } from '../../lib/calibration/card';
import type { FitResult, PatchFit } from '../../lib/calibration/fit';
import { spoolChanges } from '../../lib/calibration/review';
import { fill } from '../Export/planView';
import { CardPicture, type PatchPaint } from './CardPicture';
import { SWATCH_RING } from './PrintStep';

const TONE = {
  good: 'bg-emerald-500/10 ring-emerald-400/30 text-emerald-300',
  usable: 'bg-amber-500/10 ring-amber-400/30 text-amber-300',
  retake: 'bg-rose-500/10 ring-rose-400/30 text-rose-300',
};

export function ResultStep({
  fit,
  layout,
  filaments,
  observed,
  onBack,
  onApply,
}: {
  fit: FitResult;
  layout: CardLayout;
  filaments: Map<string, Filament>;
  observed: number[];
  onBack: () => void;
  onApply: (ids: string[]) => void;
}) {
  const t = useT();
  const { baseId } = layout.spec;
  const changes = useMemo(() => spoolChanges(fit, baseId, filaments), [fit, baseId, filaments]);
  const [chosen, setChosen] = useState(
    () => new Set(changes.filter((c) => !c.doubtful || fit.verdict === 'good').map((c) => c.id)),
  );

  const paint: (PatchPaint | null)[] = observed.map((k) => {
    const p = k >= 0 ? fit.patches[k] : undefined;
    return p ? { left: p.photographed, right: p.after, flagged: p.outlier } : null;
  });
  const errors = (id: string) => {
    const mine = layout.patches.flatMap((p, i) =>
      observed[i] >= 0 && (id === baseId || p.stack.includes(id)) ? [fit.patches[observed[i]]] : [],
    );
    const mean = (pick: (p: PatchFit) => number) =>
      mine.length ? mine.reduce((sum, p) => sum + pick(p), 0) / mine.length : 0;
    return `ΔE ${mean((p) => p.deBefore).toFixed(1)} → ${mean((p) => p.deAfter).toFixed(1)}`;
  };

  return (
    <div className="space-y-4">
      <div className={`rounded-lg ring-1 px-3 py-2.5 ${TONE[fit.verdict]}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="text-sm font-semibold">{t(`cal.verdict.${fit.verdict}`)}</span>
          <span className="text-xs num">
            {t('cal.accuracy')}{' '}
            {fill(t('cal.accuracyValue'), { before: fit.meanBefore.toFixed(1), after: fit.meanAfter.toFixed(1) })}
          </span>
        </div>
        <p className="text-xs mt-1 opacity-90">
          {fill(t(`cal.reason.${fit.reason}`), { n: fit.patches.filter((p) => p.outlier).length })}
        </p>
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="label">{t('cal.spools')}</span>
          <span className="text-[11px] text-ink-400">
            {t('cal.before')} → {t('cal.after')}
          </span>
        </div>
        <ul className="space-y-1.5">
          {changes.map((row) => (
            <li key={row.id}>
              <label className="flex items-center gap-2.5 rounded-lg bg-white/5 ring-1 ring-white/5 px-2.5 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-accent-c shrink-0"
                  checked={chosen.has(row.id)}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) next.add(row.id);
                    else next.delete(row.id);
                    setChosen(next);
                  }}
                />
                <span className="flex-1 min-w-0">
                  <span className="block text-xs truncate">{filaments.get(row.id)?.name ?? row.id}</span>
                  {row.doubtful && <span className="block text-[11px] text-amber-300">{t('cal.moved')}</span>}
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <span className="h-6 w-6 rounded" style={{ background: rgbToHex(row.before), boxShadow: SWATCH_RING }} />
                  <ArrowRight className="h-3 w-3 text-ink-400" />
                  <span className="h-6 w-6 rounded" style={{ background: rgbToHex(row.after), boxShadow: SWATCH_RING }} />
                </span>
                <span className="num text-[11px] text-ink-300 whitespace-nowrap w-[5.5rem] text-right shrink-0">
                  {errors(row.id)}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>

      <div>
        <div className="label mb-2">{t('cal.patches')}</div>
        <div className="rounded-xl bg-white/5 ring-1 ring-white/5 p-3">
          <CardPicture layout={layout} filaments={filaments} paint={paint} label={t('cal.patches')} />
        </div>
      </div>

      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" className="btn" onClick={onBack}>
          {t(fit.verdict === 'retake' ? 'cal.retake' : 'cal.back')}
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={fit.verdict === 'retake' || chosen.size === 0}
          onClick={() => onApply(changes.filter((c) => chosen.has(c.id)).map((c) => c.id))}
        >
          <Check className="h-4 w-4" />
          {t('cal.apply')}
        </button>
      </div>
    </div>
  );
}
