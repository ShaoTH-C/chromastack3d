import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Search } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { searchNamedColors } from '../../lib/color/lookup';
import { useNamedColors } from './useNamedColors';

const LIMIT = 12;

const STARTERS = [
  'red', 'blue', 'green', 'gold', 'rebeccapurple',
  'Pantone 286 C', 'Pantone 485 C', 'Pantone Cool Gray 7 C',
  'RAL 3020', 'RAL 5005', 'RAL 7016', 'RAL 9005',
];

const SYSTEM = { css: 'CSS', pantone: 'Pantone', ral: 'RAL', custom: '' };

export function NamedColorPicker({ onPick }: { onPick: (hex: string) => void }) {
  const t = useT();
  const lang = useAppStore((s) => s.lang);
  const colors = useNamedColors();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const results = useMemo(
    () =>
      query.trim()
        ? searchNamedColors(query, LIMIT, colors)
        : STARTERS.flatMap((name) => colors.find((c) => c.name === name) ?? []),
    [query, colors],
  );
  useEffect(() => setActive(0), [results]);

  const moveTo = (i: number) => {
    setActive(i);
    list.current?.children[i]?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') moveTo(Math.min(results.length - 1, active + 1));
    else if (e.key === 'ArrowUp') moveTo(Math.max(0, active - 1));
    else if (e.key === 'Enter' && results[active]) onPick(results[active].hex);
    else return;
    e.preventDefault();
  };

  return (
    <>
      <div className="relative p-3 border-b border-white/5">
        <Search className="absolute left-[22px] top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-400 pointer-events-none" />
        <input
          data-autofocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
          className="input w-full pl-8"
          placeholder={t('target.placeholder')}
          aria-label={t('target.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <ul
        ref={list}
        id={listId}
        role="listbox"
        aria-label={t('target.names')}
        className="max-h-[min(20rem,calc(100dvh-8rem))] overflow-y-auto scrollbar-thin p-1.5"
      >
        {results.map((c, i) => {
          const note = (lang === 'zh' && c.zh) || c.desc;
          return (
            <li
              key={`${c.system}-${c.name}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 cursor-pointer ${i === active ? 'bg-white/10' : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => onPick(c.hex)}
            >
              <span className="h-5 w-5 rounded-md ring-1 ring-white/10 shrink-0" style={{ background: c.hex }} />
              <span className="flex-1 min-w-0 truncate text-xs">
                {c.name}
                {note && <span className="text-ink-400"> {note}</span>}
              </span>
              <span className="text-[11px] text-ink-400">{SYSTEM[c.system]}</span>
              <span
                className="num text-[11px] text-ink-300 w-20 text-right"
                title={c.system === 'css' ? undefined : t('target.approx')}
              >
                {c.system !== 'css' && '≈ '}
                {c.hex.toUpperCase()}
              </span>
            </li>
          );
        })}
        {results.length === 0 && (
          <li role="presentation" className="px-3 py-3 text-xs text-ink-400">
            {t('target.noMatch')}
          </li>
        )}
      </ul>
    </>
  );
}
