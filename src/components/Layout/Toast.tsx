import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { CheckCircle2, Info, AlertTriangle, XCircle, X } from 'lucide-react';
import { useT } from '../../i18n';

export type ToastVariant = 'info' | 'success' | 'warn' | 'error';

export interface ToastItem {
  id: number;
  msg: string;
  variant: ToastVariant;
  duration: number;
  action?: ToastAction;
}

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastOptions {
  variant?: ToastVariant;
  duration?: number;
  action?: ToastAction;
}

interface ToastStore {
  items: ToastItem[];
  push: (msg: string, opts?: ToastOptions) => number;
  remove: (id: number) => void;
}

const DEFAULT_MS = 4500;
const LONG_MS = 8000;

let toastCounter = 0;

export function toastDuration(opts: ToastOptions = {}): number {
  const asked = opts.duration ?? (opts.action ? LONG_MS : DEFAULT_MS);
  return opts.variant === 'error' ? Math.max(asked, LONG_MS) : asked;
}

export const useToastStore = create<ToastStore>((set) => ({
  items: [],
  push: (msg, opts) => {
    const id = ++toastCounter;
    const variant: ToastVariant = opts?.variant ?? 'info';
    const item = { id, msg, variant, duration: toastDuration(opts), action: opts?.action };
    set((s) => ({ items: [...s.items.filter((t) => t.action || t.msg !== msg || t.variant !== variant), item] }));
    return id;
  },
  remove: (id) =>
    set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}));

export function toast(msg: string, opts?: ToastOptions): void {
  useToastStore.getState().push(msg, opts);
}

const VARIANT_STYLES: Record<
  ToastVariant,
  { icon: typeof Info; ring: string; tint: string; iconClass: string }
> = {
  info: {
    icon: Info,
    ring: 'ring-accent-c/30',
    tint: 'from-accent-c/10 to-transparent',
    iconClass: 'text-accent-c',
  },
  success: {
    icon: CheckCircle2,
    ring: 'ring-emerald-400/30',
    tint: 'from-emerald-500/10 to-transparent',
    iconClass: 'text-emerald-300',
  },
  warn: {
    icon: AlertTriangle,
    ring: 'ring-amber-400/30',
    tint: 'from-amber-500/10 to-transparent',
    iconClass: 'text-amber-300',
  },
  error: {
    icon: XCircle,
    ring: 'ring-rose-400/30',
    tint: 'from-rose-500/10 to-transparent',
    iconClass: 'text-rose-300',
  },
};

const STACK = 'flex flex-col gap-2';

export function ToastContainer() {
  const items = useToastStore((s) => s.items);
  const remove = useToastStore((s) => s.remove);
  const rows = (list: ToastItem[]) => list.map((t, i) => <ToastRow key={t.id} item={t} stagger={i} onDismiss={remove} />);

  return (
    // live regions have to stay mounted for screen readers
    <div className="fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-auto lg:top-4 z-[100] flex flex-col pointer-events-none w-[320px] max-w-[calc(100vw-2rem)]">
      <div className={`${STACK} [&:not(:empty)]:mb-2`} role="alert">
        {rows(items.filter((t) => t.variant === 'error'))}
      </div>
      <div className={STACK} role="status" aria-live="polite">
        {rows(items.filter((t) => t.variant !== 'error'))}
      </div>
    </div>
  );
}

function ToastRow({
  item,
  stagger,
  onDismiss,
}: {
  item: ToastItem;
  stagger: number;
  onDismiss: (id: number) => void;
}) {
  const { icon: Icon, ring, tint, iconClass } = VARIANT_STYLES[item.variant];
  const t = useT();
  const [held, setHeld] = useState(false);
  const [away, setAway] = useState(() => document.hidden);

  useEffect(() => {
    const onChange = () => setAway(document.hidden);
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setMounted(true));
    return () => window.cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (held || away) return;
    const id = window.setTimeout(() => onDismiss(item.id), item.duration);
    return () => window.clearTimeout(id);
  }, [held, away, item.id, item.duration, onDismiss]);

  return (
    <div
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className={[
        'pointer-events-auto card-tight toast px-3 py-2.5 flex items-start gap-2.5',
        'bg-gradient-to-br',
        tint,
        'ring-1',
        ring,
        'transition-all duration-200 ease-out',
        mounted ? 'opacity-100 translate-x-0' : 'opacity-0 translate-x-3',
      ].join(' ')}
      style={{
        transitionDelay: mounted ? `${Math.min(stagger * 40, 120)}ms` : '0ms',
      }}
    >
      <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${iconClass}`} />
      <div className="flex-1 min-w-0 text-xs text-ink-100 leading-snug whitespace-pre-line">
        {item.msg}
        {item.action && (
          <button
            type="button"
            className="mt-1 block font-semibold text-accent-c hover:underline"
            onClick={() => {
              item.action?.run();
              onDismiss(item.id);
            }}
          >
            {item.action.label}
          </button>
        )}
      </div>
      <button
        type="button"
        className="h-5 w-5 rounded hover:bg-white/10 text-ink-400 hover:text-white flex items-center justify-center shrink-0 transition"
        onClick={() => onDismiss(item.id)}
        aria-label={t('toast.dismiss')}
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

export default ToastContainer;
