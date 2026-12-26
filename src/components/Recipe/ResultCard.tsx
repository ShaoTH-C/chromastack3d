import { useMemo } from 'react';
import { Crosshair } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { isEdited, shownLayers, useSwatchSettings } from '../../hooks/useSolver';
import { composite } from '../../lib/color/mixing';
import { rgbToHex, rgbToLab } from '../../lib/color/conversion';
import { deltaE2000 } from '../../lib/color/deltaE';
import { deltaELevel } from '../ui/deltaE';
import { AutoPickButton } from '../Image/AutoPickButton';
import { PaletteHint } from '../Image/PaletteHint';

export function ResultCard() {
  const t = useT();
  const layers = useAppStore(shownLayers);
  const edited = useAppStore(isEdited);
  // the stack lags behind the target while a color is dragged
  const solvedDeltaE = useAppStore((s) => s.recipe?.deltaE ?? 0);
  const filamentMap = useAppStore((s) => s.filamentMap);
  const settings = useSwatchSettings();
  const targetColor = useAppStore((s) => s.targetColor);
  const targetHex = useAppStore((s) => s.targetHex);
  const threshold = useAppStore((s) => s.feasibilityThreshold);
  const bins = useMemo(
    () => [{ id: 'target', color: targetColor, hex: targetHex, weight: 1, pixelCount: 1 }],
    [targetColor, targetHex],
  );

  const predicted = layers.length ? composite(layers, filamentMap, settings) : null;
  const dE = predicted ? deltaE2000(rgbToLab(predicted), rgbToLab(targetColor)) : null;

  return (
    <div className="card">
      <div className="flex items-center gap-2.5 mb-4">
        <Crosshair className="h-4 w-4 text-accent-c" />
        <h2 className="h-section">{t('result.title')}</h2>
      </div>
      <div className="grid grid-cols-2 rounded-xl overflow-hidden ring-1 ring-white/10 h-28">
        <span style={{ background: targetHex }} />
        <span style={{ background: predicted ? rgbToHex(predicted) : undefined }} />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-3 text-xs text-ink-300">
        <span>
          {t('result.target')}
          <span className="num block text-ink-50">{targetHex.toUpperCase()}</span>
        </span>
        <span>
          {t('result.predicted')}
          <span className="num block text-ink-50">{predicted ? rgbToHex(predicted).toUpperCase() : '—'}</span>
        </span>
      </div>
      {dE !== null && (
        <div className="mt-4 flex items-baseline justify-between gap-2">
          <span className="text-xs text-ink-300">
            {t('result.deltaE')} · {t(`deltaE.${deltaELevel(dE).key}`)}
          </span>
          <span className={`num text-2xl font-semibold ${deltaELevel(dE).text}`}>{dE.toFixed(1)}</span>
        </div>
      )}
      {dE !== null && solvedDeltaE > threshold && !edited && (
        <div className="mt-3 pt-3 border-t border-white/5 space-y-2.5">
          <p className="text-xs text-ink-300">{t('result.outOfReach')}</p>
          <PaletteHint bins={bins} fallback={<AutoPickButton bins={bins} className="btn w-full !py-1.5" />} />
        </div>
      )}
    </div>
  );
}
