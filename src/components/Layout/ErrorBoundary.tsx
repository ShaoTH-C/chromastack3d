import { Component, type ReactNode } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { forgetEverything, useAppStore } from '../../store/useAppStore';
import { useTheme } from '../../hooks/useTheme';
import { useT } from '../../i18n';
import { isChunkLoadError } from '../../lib/chunkError';

const RELOAD_FLAG = 'chromastack/chunk-reload';

function reloadAlreadyUsed(): boolean {
  try {
    return sessionStorage.getItem(RELOAD_FLAG) !== null;
  } catch {
    // no storage, no way to cap the reloads
    return true;
  }
}

type Fallback = ReactNode | ((error: Error, reset: () => void) => ReactNode);

interface Props {
  children: ReactNode;
  fallback?: Fallback;
  page?: boolean;
}

interface State {
  error: Error | null;
  reloading: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, reloading: false };

  static getDerivedStateFromError(error: Error): State {
    return { error, reloading: isChunkLoadError(error) && !reloadAlreadyUsed() };
  }

  componentDidCatch() {
    if (!this.state.reloading) return;
    try {
      sessionStorage.setItem(RELOAD_FLAG, '1');
    } catch {
      this.setState({ reloading: false });
      return;
    }
    window.location.reload();
  }

  reset = () => this.setState({ error: null, reloading: false });

  render() {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    const { fallback, page } = this.props;
    let body: ReactNode;
    if (typeof fallback === 'function') body = fallback(error, this.reset);
    else if (fallback !== undefined) body = fallback;
    else body = <ErrorCard error={error} reloading={reloading} page={page} onReset={this.reset} />;
    if (!page) return body;
    return <PageFrame>{body}</PageFrame>;
  }
}

function PageFrame({ children }: { children: ReactNode }) {
  useTheme();
  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-md">{children}</div>
    </div>
  );
}

function ErrorCard({
  error,
  reloading,
  page = false,
  onReset,
}: {
  error: Error;
  reloading: boolean;
  page?: boolean;
  onReset: () => void;
}) {
  const t = useT();
  const mode = useAppStore((s) => s.mode);
  const setMode = useAppStore((s) => s.setMode);

  if (reloading) {
    return (
      <div className="card flex items-center gap-2.5 text-xs text-ink-300" role="status">
        <Loader2 className="h-4 w-4 animate-spin text-accent-c" />
        {t('error.reloading')}
      </div>
    );
  }

  const text = isChunkLoadError(error) ? 'error.chunk' : page ? 'error.page' : 'error.card';
  const reload = () => window.location.reload();
  const elsewhere = mode === 'image' ? 'swatch' : 'image';
  const leave = () => {
    setMode(elsewhere);
    onReset();
  };
  const startOver = () => void forgetEverything().then(reload);
  return (
    <div className="card" role="alert">
      <div className="flex items-center gap-2.5 mb-2">
        <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0" />
        <h2 className="h-section">{t(`${text}.title`)}</h2>
      </div>
      <p className="text-xs text-ink-300">{t(`${text}.body`)}</p>
      {error.message && (
        <details className="mt-2 text-[11px] text-ink-400">
          <summary className="cursor-pointer select-none">{t('error.details')}</summary>
          <p className="mt-1 num break-words">{error.message}</p>
        </details>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn-primary" onClick={reload}>
          {t('error.reload')}
        </button>
        <button type="button" className="btn" onClick={page ? startOver : leave}>
          {page ? t('error.reset') : t('error.goTo').replace('{tab}', t(`mode.${elsewhere}`))}
        </button>
      </div>
    </div>
  );
}
