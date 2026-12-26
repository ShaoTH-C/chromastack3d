import { useEffect, useMemo, useState } from 'react';
import { Loader2, Pencil, SwatchBook } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { solveBatchAgain } from '../../hooks/useBatchSolver';
import { useT } from '../../i18n';
import { inkOn } from '../../lib/color/contrast';
import { rgbToHex } from '../../lib/color/conversion';
import { colorRows } from '../../lib/image/colorSwaps';
import type { PaletteBin } from '../../lib/image/contract';
import { deltaELevel } from '../ui/deltaE';
import { fill } from '../Export/planView';
import { AutoPickButton } from './AutoPickButton';

const SHOWN = 12;
const SETTLE_MS = 120;

export function ImageColorsCard() {
  const t = useT();
  const bins = useAppStore((s) => s.quantized?.bins);
  const batch = useAppStore((s) => s.batch);
  const filamentMap = useAppStore((s) => s.filamentMap);
  const empty = useAppStore((s) => !s.amsSlots.some(Boolean));
  const failed = useAppStore((s) => s.batchFailed);
  const swapColor = useAppStore((s) => s.swapColor);
  const [all, setAll] = useState(false);
  const recipes = useMemo(() => new Map(batch?.recipes.map((r) => [r.binId, r])), [batch]);
  const rows = useMemo(() => colorRows(bins ?? []), [bins]);
  if (!bins) return null;

  return (
    <div className="card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
        <SwatchBook className="h-4 w-4 text-accent-m" />
        <h2 className="h-section">{t('colors.title')}</h2>
        {batch ? (
          <span className="text-xs text-ink-400 tabular-nums">
            {fill(t('colors.summary'), { mean: batch.meanDeltaE.toFixed(1), max: batch.maxDeltaE.toFixed(1) })}
          </span>
        ) : (
          !empty && !failed && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-400" />
        )}
        <div className="ml-auto">
          <AutoPickButton bins={bins} />
        </div>
      </div>

      {failed ? (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-xs text-rose-400">
          {t('solver.batchFailed')}
          <button type="button" className="btn !py-1 !px-2 !text-[11px]" onClick={solveBatchAgain}>
            {t('colors.retry')}
          </button>
        </div>
      ) : (
        empty && <p className="mb-3 text-xs text-ink-300">{t('mesh.error.noFilament')}</p>
      )}

      <p className="mb-3 text-[11px] text-ink-400">{t('colors.hint')}</p>
      <ul className="grid gap-x-5 gap-y-2.5 sm:grid-cols-2">
        {rows.slice(0, all ? undefined : SHOWN).map((row) => {
          const [bin] = row;
          const r = recipes.get(bin.id);
          const weight = row.reduce((sum, b) => sum + b.weight, 0);
          return (
            <li key={bin.id} className="flex items-center gap-3">
              <span className="flex h-8 w-16 shrink-0 rounded-md overflow-hidden ring-1 ring-white/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-c">
                <TargetPick bin={bin} />
                <span className="flex flex-1">
                  {row.map((b) => {
                    const print = recipes.get(b.id)?.predicted;
                    const hex = print && rgbToHex(print);
                    return <span key={b.id} style={{ background: hex, flexGrow: b.pixelCount }} title={hex?.toUpperCase()} />;
                  })}
                </span>
              </span>
              <span className="flex-1 min-w-0">
                <span className="flex h-2 rounded-full overflow-hidden ring-1 ring-white/10">
                  {r?.layers.map((l, i) => {
                    const f = filamentMap.get(l.filamentId);
                    return (
                      <span
                        key={i}
                        style={{ background: f?.hex, flexGrow: l.thickness }}
                        title={`${f?.name ?? l.filamentId} ${l.thickness.toFixed(2)} mm`}
                      />
                    );
                  })}
                </span>
                <span className="flex items-center gap-2 mt-1 text-[11px] text-ink-400 tabular-nums">
                  {(weight * 100).toFixed(weight < 0.1 ? 1 : 0)}%
                  {bin.own && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-ink-200 hover:text-white"
                      onClick={() => bin.own && swapColor(bin.own.hex, null)}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-sm ring-1 ring-white/20"
                        style={{ background: bin.own.hex }}
                      />
                      {t('colors.restore')}
                    </button>
                  )}
                </span>
              </span>
              {r && <span className={`num text-xs ${deltaELevel(r.deltaE).text}`}>ΔE {r.deltaE.toFixed(1)}</span>}
            </li>
          );
        })}
      </ul>
      {rows.length > SHOWN && (
        <button
          type="button"
          className="mt-3 w-full text-xs text-ink-400 hover:text-white"
          onClick={() => setAll((v) => !v)}
        >
          {all ? t('colors.fewer') : fill(t('colors.all'), { n: rows.length })}
        </button>
      )}
    </div>
  );
}

function TargetPick({ bin }: { bin: PaletteBin }) {
  const t = useT();
  const swapColor = useAppStore((s) => s.swapColor);
  const [draft, setDraft] = useState<string | null>(null);
  const own = bin.own?.hex ?? bin.hex;
  useEffect(() => {
    if (draft === null) return;
    const timer = setTimeout(() => {
      swapColor(own, draft);
      setDraft(null);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [draft, own, swapColor]);

  const hex = draft ?? bin.hex;
  const label = fill(t('colors.swap'), { hex: bin.hex.toUpperCase() });
  return (
    <label className="group relative flex-1 cursor-pointer" style={{ background: hex }} title={label}>
      <Pencil
        className="absolute bottom-1 left-1 h-2.5 w-2.5 opacity-60 group-hover:opacity-100"
        style={{ color: inkOn(hex) }}
      />
      <input
        type="color"
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        value={hex}
        onChange={(e) => setDraft(e.target.value)}
        aria-label={label}
      />
    </label>
  );
}

export default ImageColorsCard;
