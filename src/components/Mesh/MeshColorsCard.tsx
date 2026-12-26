import { Loader2, SwatchBook } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { rgbToHex } from '../../lib/color/conversion';
import { deltaELevel } from '../ui/deltaE';

export function MeshColorsCard() {
  const t = useT();
  const plan = useAppStore((s) => s.meshPlan);
  const failed = useAppStore((s) => s.meshFailed);
  const filamentMap = useAppStore((s) => s.filamentMap);
  const hasAms = useAppStore((s) => s.amsSlots.some(Boolean));
  const spool = (slot: number) => filamentMap.get(plan?.slots[slot] ?? '');
  const hasFlat = !!plan && plan.flatZ.length > 0;

  return (
    <div className="card">
      <div className="flex items-center gap-3 mb-4">
        <SwatchBook className="h-4 w-4 text-accent-m" />
        <h2 className="h-section">{t('colors.title')}</h2>
        {!plan && hasAms && !failed && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-400" />}
      </div>
      {!hasAms && <p className="text-xs text-ink-400">{t('mesh.error.noFilament')}</p>}
      {failed && hasAms && <p className="text-xs text-rose-400">{t('solver.meshFailed')}</p>}
      {plan && (
        <ul className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {plan.bins.map((b) => (
            <li key={b.id} className="flex items-center gap-3">
              <span className="flex h-10 w-14 shrink-0 rounded-md overflow-hidden ring-1 ring-white/10">
                <span className="flex-1" style={{ background: rgbToHex(b.target) }} title={t('mesh.bin.target')} />
                <span className="flex-1 flex flex-col">
                  {hasFlat && (
                    <span className="flex-1" style={{ background: rgbToHex(b.flat.predicted) }} title={t('mesh.bin.top')} />
                  )}
                  <span className="flex-1" style={{ background: rgbToHex(b.wall.predicted) }} title={t('mesh.bin.side')} />
                </span>
              </span>
              <span className="flex-1 min-w-0 space-y-1.5">
                {hasFlat && (
                  <Row label={t('mesh.bin.top')} deltaE={b.flat.deltaE}>
                    <span className="flex h-2 flex-1 rounded-full overflow-hidden ring-1 ring-white/10">
                      {b.flat.layers.map((l, i) => {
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
                  </Row>
                )}
                <Row label={t('mesh.bin.side')} deltaE={b.wall.deltaE}>
                  <span className="flex flex-1 gap-0.5" title={b.wall.cycle.map((s) => spool(s)?.name).join(' / ')}>
                    {b.wall.cycle.map((s, i) => (
                      <span
                        key={i}
                        className="h-2 w-4 rounded-sm ring-1 ring-white/10"
                        style={{ background: spool(s)?.hex }}
                      />
                    ))}
                  </span>
                </Row>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ label, deltaE, children }: { label: string; deltaE: number; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2 text-[11px]">
      <span className="shrink-0 text-ink-400">{label}</span>
      {children}
      <span className={`num shrink-0 ${deltaELevel(deltaE).text}`}>ΔE {deltaE.toFixed(1)}</span>
    </span>
  );
}

export default MeshColorsCard;
