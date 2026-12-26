import { useMemo, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Layers, Loader2, Minus, Plus, RotateCw, Undo2 } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { isEdited, shownLayers, solveAgain, useSwatchSettings } from '../../hooks/useSolver';
import { cumulative, type Layer } from '../../lib/color/mixing';
import { inkOn } from '../../lib/color/contrast';
import { rgbToHex, rgbToLab } from '../../lib/color/conversion';
import { deltaE2000 } from '../../lib/color/deltaE';
import { addLayer, bandLayers, moveBand, resizeBand, sameStack, type StackGrid } from '../../lib/stackEdit';
import { DeltaEBadge } from '../ui/deltaE';
import { fill, layersText } from '../Export/planView';

const BAND_PX = { min: 46, max: 92, perMm: 150 };

export function RecipeCard() {
  const t = useT();
  const recipe = useAppStore((s) => s.recipe);
  const layers = useAppStore(shownLayers);
  const edited = useAppStore(isEdited);
  const setManual = useAppStore((s) => s.setManualLayers);
  const filamentMap = useAppStore((s) => s.filamentMap);
  const amsSlots = useAppStore((s) => s.amsSlots);
  const baseFilamentId = useAppStore((s) => s.baseFilamentId);
  const targetColor = useAppStore((s) => s.targetColor);
  const solving = useAppStore((s) => s.solving);
  const failed = useAppStore((s) => s.solveFailed);
  const settings = useSwatchSettings();

  const series = useMemo(() => cumulative(layers, filamentMap, settings), [layers, filamentMap, settings]);
  const dE = deltaE2000(rgbToLab(series[series.length - 1]), rgbToLab(targetColor));
  const total = layers.reduce((s, l) => s + l.thickness, 0);
  const spools = [...new Set(amsSlots)].flatMap((id) => (id && filamentMap.get(id)) || []);

  const grid: StackGrid = {
    step: settings.layerStep,
    nozzle: settings.nozzle,
    printFlipped: !!settings.printFlipped,
    hasBase: baseFilamentId !== null && layers[0]?.filamentId === baseFilamentId,
  };
  const backlit = settings.viewingMode === 'transmissive';
  const plate = <Divider>{t('recipe.plate')}</Divider>;
  const edit = (next: Layer[]) =>
    setManual(next.length === 0 || (recipe && !failed && sameStack(next, recipe.layers)) ? null : next);

  return (
    <div className="card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 min-h-[30px] mb-4">
        <Layers className="h-4 w-4 text-accent-m" />
        <h2 className="h-section">{t('recipe.header')}</h2>
        {solving && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-400" />}
        {layers.length > 0 && (
          <span className="text-xs text-ink-400 tabular-nums">
            {fill(t('recipe.total'), { mm: total.toFixed(2) })}
          </span>
        )}
        {edited && (
          <div className="ml-auto flex items-center gap-2">
            {recipe && !failed && (
              <button type="button" className="btn !py-1 !px-2 !text-[11px]" onClick={() => setManual(null)}>
                <Undo2 className="h-3.5 w-3.5" />
                {t('recipe.undoEdits')}
              </button>
            )}
            <span className="hidden sm:inline">
              <DeltaEBadge value={dE} />
            </span>
          </div>
        )}
      </div>

      {layers.length === 0 ? (
        <div className="py-16 text-center text-sm text-ink-400">
          {spools.length === 0 ? (
            t('recipe.empty')
          ) : failed ? (
            <>
              <p>{t('solver.swatchFailed')}</p>
              <button type="button" className="btn mt-3" onClick={solveAgain}>
                <RotateCw className="h-3.5 w-3.5" />
                {t('recipe.retry')}
              </button>
            </>
          ) : (
            t('recipe.solving')
          )}
        </div>
      ) : (
        <>
          {grid.printFlipped && plate}
          <ol className="rounded-xl overflow-hidden ring-1 ring-white/10">
            {layers
              .map((layer, i) => {
                const f = filamentMap.get(layer.filamentId);
                if (!f) return null;
                const isBase = i === 0 && grid.hasBase;
                const n = bandLayers(layers, i, grid);
                const label = (key: string) => fill(t(key), { name: f.name });
                return (
                  <li
                    key={i}
                    className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 border-t border-black/15 first:border-t-0"
                    style={{
                      height: Math.min(BAND_PX.max, Math.max(BAND_PX.min, layer.thickness * BAND_PX.perMm)),
                      background: f.hex,
                      color: inkOn(f.hex),
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold leading-tight truncate">{f.name}</span>
                      {isBase && <span className="block text-[11px]">{t('recipe.base')}</span>}
                    </span>
                    <span className="ml-auto shrink-0 text-right tabular-nums">
                      <span className="block text-sm font-semibold leading-tight">
                        {layersText(n, t)}
                      </span>
                      <span className="block text-[11px]">{layer.thickness.toFixed(2)} mm</span>
                    </span>
                    {isBase ? (
                      // as wide as the buttons
                      <span className="w-[102px] sm:w-[124px] shrink-0" />
                    ) : (
                      <span className="flex gap-0.5 sm:gap-1 shrink-0">
                        <BandButton label={label('recipe.less')} onClick={() => edit(resizeBand(layers, i, -1, grid))}>
                          <Minus className="h-3.5 w-3.5" />
                        </BandButton>
                        <BandButton label={label('recipe.more')} onClick={() => edit(resizeBand(layers, i, 1, grid))}>
                          <Plus className="h-3.5 w-3.5" />
                        </BandButton>
                        <BandButton
                          label={label('recipe.up')}
                          disabled={i === layers.length - 1}
                          onClick={() => edit(moveBand(layers, i, 1, grid))}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </BandButton>
                        <BandButton
                          label={label('recipe.down')}
                          disabled={i === (grid.hasBase ? 1 : 0)}
                          onClick={() => edit(moveBand(layers, i, -1, grid))}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </BandButton>
                      </span>
                    )}
                  </li>
                );
              })
              .reverse()}
          </ol>
          {!grid.printFlipped && plate}
          {backlit && (
            <div className="mt-2 rounded-md bg-amber-200/15 ring-1 ring-amber-200/30 py-1 text-center text-[11px] text-amber-100">
              {t('recipe.lamp')}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-300">
            {t('recipe.add')}
            {spools.map((f) => (
              <button
                key={f.id}
                type="button"
                className="h-7 w-7 rounded-md ring-1 ring-white/20 hover:ring-white/60 transition"
                style={{ background: f.hex }}
                title={f.name}
                aria-label={`${t('recipe.add')} ${f.name}`}
                onClick={() => edit(addLayer(layers, f.id, grid))}
              />
            ))}
          </div>

          <div className="mt-5 pt-4 border-t border-white/5">
            <div className="text-xs text-ink-300 mb-2">{t('recipe.buildUp')}</div>
            <div className="h-9 flex rounded-lg overflow-hidden ring-1 ring-white/10">
              {layers.map((l, i) => (
                <span
                  key={i}
                  className="flex-1"
                  style={{ background: rgbToHex(series[i + 1]) }}
                  title={`${filamentMap.get(l.filamentId)?.name ?? ''} · ${rgbToHex(series[i + 1])}`}
                />
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function BandButton({
  label,
  ...rest
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-md bg-black/15 hover:bg-black/30 transition disabled:opacity-30 disabled:hover:bg-black/15"
      {...rest}
    />
  );
}

function Divider({ children }: { children: ReactNode }) {
  return (
    <div className="my-2 flex items-center gap-3 text-[11px] text-ink-400">
      <span className="flex-1 border-t-2 border-dashed border-white/15" />
      {children}
      <span className="flex-1 border-t-2 border-dashed border-white/15" />
    </div>
  );
}
