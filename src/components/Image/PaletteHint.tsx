import { useState, type ReactNode } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { applyPick, usePalettePick } from '../../hooks/usePalettePick';
import { worthHint } from '../../lib/optimizer/autoPickGain';
import type { PaletteBin } from '../../lib/image/contract';
import { fill } from '../Export/planView';
import { toast } from '../Layout/Toast';
import { AutoPickDialog } from './AutoPickButton';

export function PaletteHint({
  bins,
  className = '',
  fallback = null,
}: {
  bins: PaletteBin[];
  className?: string;
  fallback?: ReactNode;
}) {
  const t = useT();
  const amsSlots = useAppStore((s) => s.amsSlots);
  const filamentMap = useAppStore((s) => s.filamentMap);
  const [open, setOpen] = useState(false);
  const { outcome, fresh } = usePalettePick(bins, 300);

  const show = outcome?.current && fresh && worthHint(outcome.current, outcome.best);
  if (!open && !show) return fallback;

  const chips = (ids: (string | null)[]) => (
    <span className="flex gap-1">
      {ids.map((id) => {
        const f = id ? filamentMap.get(id) : undefined;
        return (
          f && (
            <span
              key={f.id}
              role="img"
              aria-label={f.name}
              title={f.name}
              className="h-5 w-5 rounded ring-1 ring-white/20"
              style={{ background: f.hex }}
            />
          )
        );
      })}
    </span>
  );

  return (
    <>
      {show && outcome.current && (
        <div
          className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-accent-c/10 ring-1 ring-accent-c/25 px-3 py-2.5 ${className}`}
        >
          <Sparkles className="h-4 w-4 shrink-0 text-accent-c" />
          <span className="text-xs">{t('hint.swap')}</span>
          <span className="flex items-center gap-1.5">
            {chips(amsSlots.filter((id) => !outcome.best.amsSlots.includes(id)))}
            <ArrowRight className="h-3.5 w-3.5 text-ink-400" />
            {chips(outcome.best.amsSlots.filter((id) => !amsSlots.includes(id)))}
          </span>
          <span className="num text-xs text-ink-300">
            ΔE {outcome.current.meanDeltaE.toFixed(1)} → {outcome.best.meanDeltaE.toFixed(1)}
          </span>
          <span className="ml-auto flex gap-2">
            <button type="button" className="btn !py-1.5 !text-xs" onClick={() => setOpen(true)}>
              {t('hint.mine')}
            </button>
            <button
              type="button"
              className="btn-primary !py-1.5 !text-xs"
              onClick={() => {
                applyPick(outcome, bins);
                toast(
                  fill(t('autopick.applied'), {
                    from: outcome.current!.meanDeltaE.toFixed(1),
                    to: outcome.best.meanDeltaE.toFixed(1),
                  }),
                  { variant: 'success' },
                );
              }}
            >
              {t('hint.apply')}
            </button>
          </span>
        </div>
      )}
      {open && <AutoPickDialog bins={bins} onClose={() => setOpen(false)} />}
    </>
  );
}
