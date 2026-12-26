import type { ReactNode } from 'react';

interface Props {
  label: string;
  tip?: string;
  at?: string;
  onClick: () => void;
  children: ReactNode;
}

export function CornerButton({ label, tip = label, at = '-top-1.5', onClick, children }: Props) {
  return (
    <button
      type="button"
      className={`absolute -right-1.5 ${at} h-5 w-5 rounded-full bg-ink-900 ring-1 ring-white/10 text-ink-300 hover:text-white hover:bg-ink-700 flex items-center justify-center before:absolute before:-inset-1.5 before:content-['']`}
      onClick={onClick}
      aria-label={label}
      title={tip}
    >
      {children}
    </button>
  );
}
