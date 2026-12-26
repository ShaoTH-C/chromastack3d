import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { Lock, LockOpen } from 'lucide-react';
import { PRINT_SIZE_MAX, PRINT_SIZE_MIN, useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';

export function PrintSizeControls() {
  const t = useT();
  const width = useAppStore((s) => s.physicalWidth);
  const height = useAppStore((s) => s.physicalHeight);
  const locked = useAppStore((s) => s.aspectLocked);
  const resizePrint = useAppStore((s) => s.resizePrint);
  const setAspectLocked = useAppStore((s) => s.setAspectLocked);
  const LockIcon = locked ? Lock : LockOpen;

  return (
    <div className="flex items-center gap-1.5 text-xs text-ink-300">
      <span className="mr-auto">{t('print.size')}</span>
      <MmInput
        value={width}
        min={PRINT_SIZE_MIN}
        max={PRINT_SIZE_MAX}
        onCommit={(v) => resizePrint({ width: v })}
        aria-label={t('print.width')}
      />
      <span className="text-ink-400">×</span>
      <MmInput
        value={height}
        min={PRINT_SIZE_MIN}
        max={PRINT_SIZE_MAX}
        onCommit={(v) => resizePrint({ height: v })}
        aria-label={t('print.height')}
      />
      mm
      <button
        type="button"
        className={`rounded-md p-1.5 hover:bg-white/5 ${locked ? 'text-accent-c' : 'text-ink-400'}`}
        aria-pressed={locked}
        aria-label={t('print.lockAspect')}
        onClick={() => setAspectLocked(!locked)}
        title={t(locked ? 'print.lockAspect.on' : 'print.lockAspect.off')}
      >
        <LockIcon className="h-4 w-4" />
      </button>
    </div>
  );
}

type MmInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'min' | 'max' | 'onChange' | 'type'
> & {
  value: number;
  min: number;
  max: number;
  onCommit: (mm: number) => void;
};

const BLUR_MS = 400;

export function MmInput({ value, min, max, onCommit, className, ...rest }: MmInputProps) {
  const field = useRef<HTMLInputElement>(null);
  const left = useRef<ReturnType<typeof setTimeout>>();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string | null) => {
    clearTimeout(left.current);
    if (text === null) return;
    const v = parseFloat(text);
    if (Number.isFinite(v)) onCommit(Math.min(max, Math.max(min, v)));
    setDraft(null);
  };

  // Blur is too early, it can move the button from under the pointer,
  // and an iPhone sends none at all
  useEffect(() => {
    if (draft === null) return;
    const onClick = (e: MouseEvent) => {
      if (e.target !== field.current) commit(draft);
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  });

  return (
    <input
      {...rest}
      ref={field}
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      value={draft ?? String(value)}
      onChange={(e) => {
        const kind = (e.nativeEvent as InputEvent).inputType ?? '';
        if (/^(insert(?!Replacement)|delete|history)/.test(kind)) setDraft(e.target.value);
        else commit(e.target.value);
      }}
      onFocus={() => clearTimeout(left.current)}
      onBlur={() => {
        left.current = setTimeout(() => commit(draft), BLUR_MS);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'Tab') commit(draft);
        if (e.key === 'Escape') setDraft(null);
      }}
      // the wheel changes a focused number field
      onWheel={(e) => e.currentTarget.blur()}
      className={className ?? 'input no-spin !py-1 !px-2 !text-[13px] w-16 num'}
    />
  );
}
