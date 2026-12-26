import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import type { Filament } from '../../lib/color/mixing';
import { spoolStatus } from '../../lib/filaments/status';
import { fill } from '../Export/planView';

export function StatusPill({ filament }: { filament: Filament }) {
  const t = useT();
  const lang = useAppStore((s) => s.lang);
  const status = spoolStatus(filament);
  const text =
    status === 'calibrated' && filament.calibratedAt
      ? fill(t('cal.status.calibratedOn'), {
          date: new Date(filament.calibratedAt).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US'),
        })
      : t(`cal.status.${status}`);
  const tone =
    status === 'calibrated' ? 'text-emerald-300' : status === 'measured' ? 'text-ink-300' : 'text-amber-300';
  return <span className={`pill !py-0.5 whitespace-nowrap ${tone}`}>{text}</span>;
}
