import { useT } from '../../i18n';

const LEVELS = [
  { below: 1, key: 'same', text: 'text-emerald-300', pill: 'bg-emerald-500/10 border-emerald-400/30' },
  { below: 2.5, key: 'tiny', text: 'text-emerald-300', pill: 'bg-emerald-500/10 border-emerald-400/30' },
  { below: 5, key: 'close', text: 'text-cyan-300', pill: 'bg-cyan-500/10 border-cyan-400/30' },
  { below: 10, key: 'visible', text: 'text-amber-300', pill: 'bg-amber-500/10 border-amber-400/30' },
  { below: Infinity, key: 'far', text: 'text-rose-300', pill: 'bg-rose-500/10 border-rose-400/30' },
];

export const deltaELevel = (dE: number) => LEVELS.find((l) => dE < l.below) ?? LEVELS[LEVELS.length - 1];

export function DeltaEBadge({ value }: { value: number }) {
  const t = useT();
  const level = deltaELevel(value);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] whitespace-nowrap ${level.text} ${level.pill}`}
    >
      <span className="num font-semibold">ΔE {value.toFixed(1)}</span>
      {t(`deltaE.${level.key}`)}
    </span>
  );
}
