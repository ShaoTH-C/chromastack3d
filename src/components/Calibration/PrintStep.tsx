import { useMemo } from 'react';
import { AlertTriangle, ArrowRight, Download } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import type { Filament } from '../../lib/color/mixing';
import {
  cardColors,
  cardEstimate,
  cardTrouble,
  layoutCard,
  planCard,
  type CardSpec,
} from '../../lib/calibration/card';
import { hasReference } from '../../lib/calibration/fit';
import { sameCard } from '../../lib/calibration/session';
import { findPrinter } from '../../lib/export/bambuProject';
import { DEFAULT_NOZZLE } from '../../lib/slicer';
import { fill, slicerText, timeText } from '../Export/planView';
import { PrinterSelect } from '../Export/PrinterSelect';
import { CardPicture } from './CardPicture';
import { StatusPill } from './StatusPill';

export const SWATCH_RING = '0 0 0 1px rgba(128,128,140,0.5)';

export function CardSwatches({ card, filaments }: { card: CardSpec; filaments: Map<string, Filament> }) {
  return (
    <span className="flex items-center gap-1.5">
      {[card.baseId, ...cardColors(card)].map((id) => (
        <span
          key={id}
          className="h-5 w-5 rounded"
          style={{ background: filaments.get(id)?.hex, boxShadow: SWATCH_RING }}
          title={filaments.get(id)?.name}
        />
      ))}
    </span>
  );
}

function Note({ children }: { children: string }) {
  return (
    <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 ring-1 ring-amber-400/30 px-3 py-2 text-xs text-amber-300">
      <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
      {children}
    </p>
  );
}

export function PrintStep({
  loaded,
  cards,
  onPrinted,
  onDownload,
}: {
  loaded: CardSpec | null;
  cards: CardSpec[];
  onPrinted: (card: CardSpec) => void;
  onDownload: () => void;
}) {
  const t = useT();
  const filaments = useAppStore((s) => s.filamentMap);
  const slots = useAppStore((s) => s.amsSlots);
  const baseId = useAppStore((s) => s.baseFilamentId);
  const printer = findPrinter(useAppStore((s) => s.printer));
  const material = useAppStore((s) => s.material);
  const layout = useMemo(() => (loaded ? layoutCard(loaded) : null), [loaded]);
  const plan = useMemo(() => (layout ? planCard(layout, filaments) : null), [layout, filaments]);
  const estimate = layout && plan && cardEstimate(layout, plan, material);
  const trouble = loaded ? cardTrouble(loaded, filaments) : null;
  const ready = !!loaded && !trouble;
  const others = cards.filter((c) => !loaded || !sameCard(c, loaded));

  return (
    <div className="space-y-4">
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {slots.slice(0, 4).map((id, i) => {
          const f = id ? filaments.get(id) : undefined;
          return (
            <li key={i} className="flex items-center gap-2 rounded-lg bg-white/5 ring-1 ring-white/5 px-2.5 py-2 min-w-0">
              <span className="num text-[11px] text-ink-400 w-3 shrink-0">{i + 1}</span>
              <span
                className="h-5 w-5 rounded shrink-0"
                style={{ background: f ? f.hex : 'transparent', boxShadow: SWATCH_RING }}
              />
              <span className="text-xs truncate flex-1 min-w-0">{f ? f.name : t('cal.slotEmpty')}</span>
              {f && id === baseId && <span className="pill !py-0.5">{t('cal.base')}</span>}
              {f && id !== baseId && <StatusPill filament={f} />}
            </li>
          );
        })}
      </ul>
      {!loaded && <Note>{t(baseId && slots.includes(baseId) ? 'cal.needColor' : 'cal.needBase')}</Note>}
      {trouble && <Note>{t(`cal.trouble.${trouble}`)}</Note>}
      {loaded && ready && layout && plan && estimate && (
        <>
          <div className="rounded-xl bg-white/5 ring-1 ring-white/5 p-3">
            <CardPicture layout={layout} filaments={filaments} label={t('cal.title')} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-ink-300">
            <span className="num">
              {fill(t('cal.cardSize'), { w: layout.width, h: layout.height, n: layout.patches.length })}
            </span>
            <span className="num">
              {fill(t('cal.cardTime'), { time: timeText(estimate.minutes, t), g: Math.round(estimate.grams) })}
            </span>
          </div>
          {!hasReference(cardColors(loaded), loaded.baseId, filaments) && (
            <p className="text-xs text-amber-300">{t('cal.noReference')}</p>
          )}
          <PrinterSelect />
          {!printer && <p className="text-xs text-ink-400">{slicerText(plan, t)}</p>}
          <details className="text-xs leading-relaxed text-ink-300">
            <summary className="cursor-pointer text-accent-c">{t('cal.how')}</summary>
            <div className="mt-2 space-y-2">
              <p>{t('cal.measure')}</p>
              <p>{t('cal.fit')}</p>
              <p>{t('cal.review')}</p>
            </div>
          </details>
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" className="btn" disabled={!ready} onClick={() => loaded && onPrinted(loaded)}>
          {t(loaded && cards.some((c) => sameCard(c, loaded)) ? 'cal.next' : 'cal.havePrint')}
          <ArrowRight className="h-4 w-4" />
        </button>
        <button type="button" className="btn-primary" disabled={!ready} onClick={onDownload}>
          <Download className="h-4 w-4" />
          {t('cal.download')}
        </button>
      </div>
      {others.length > 0 && (
        <div>
          <div className="label mb-2">{t('cal.otherCards')}</div>
          <ul className="space-y-1.5">
            {others.map((card, i) => (
              <li key={i} className="flex items-center gap-3 rounded-lg bg-white/5 ring-1 ring-white/5 px-2.5 py-2">
                <CardSwatches card={card} filaments={filaments} />
                {card.nozzle !== loaded?.nozzle && (
                  <span className="num text-[11px] text-ink-400">
                    {t('print.nozzle')} {card.nozzle ?? DEFAULT_NOZZLE} mm
                  </span>
                )}
                <button type="button" className="btn !py-1 !px-2 !text-[11px] ml-auto shrink-0" onClick={() => onPrinted(card)}>
                  {t('cal.useCard')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
