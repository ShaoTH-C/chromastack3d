import { useId } from 'react';

export function Choice<T extends string | number>({
  label,
  hideLabel = false,
  value,
  options,
  help,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  value: T;
  options: { value: T; text: string }[];
  help?: string;
  onChange: (v: T) => void;
}) {
  return (
    <div>
      {!hideLabel && <div className="text-xs text-ink-300 mb-1.5">{label}</div>}
      <div role="group" aria-label={label} className="flex gap-0.5 bg-ink-900/70 rounded-lg p-0.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
            className={`flex-1 px-2.5 py-1.5 rounded-md text-xs whitespace-nowrap tabular-nums transition ${
              o.value === value ? 'bg-white/15 text-white font-medium' : 'text-ink-300 hover:text-white'
            }`}
          >
            {o.text}
          </button>
        ))}
      </div>
      {help && <p className="text-[11px] text-ink-400 mt-1">{help}</p>}
    </div>
  );
}

export function Slider({
  label,
  value,
  text,
  min,
  max,
  step,
  help,
  onChange,
}: {
  label: string;
  value: number;
  text: string;
  min: number;
  max: number;
  step: number;
  help?: string;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <label htmlFor={id} className="text-ink-300 min-w-0">
          {label}
        </label>
        <span className="num text-ink-50 whitespace-nowrap">{text}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="mt-1 w-full accent-accent-c"
      />
      {help && <p className="text-[11px] text-ink-400">{help}</p>}
    </div>
  );
}

export function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 cursor-pointer text-xs text-ink-100">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-accent-c"
      />
      {label}
    </label>
  );
}
