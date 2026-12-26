import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Check,
  Eye,
  Languages,
  Layers,
  Link2,
  Loader2,
  Moon,
  Printer,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  Sun,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import { useAppStore, type AppState } from '../../store/useAppStore';
import { copyShareUrl } from '../../hooks/useShareUrl';
import { useTheme } from '../../hooks/useTheme';
import { useT } from '../../i18n';
import { GithubLink, ProjectFooter } from './About';
import { ModeToggle } from './ModeToggle';
import { toast } from './Toast';

type Pane = 'input' | 'preview' | 'print';

const PANES: { id: Pane; Icon: LucideIcon }[] = [
  { id: 'input', Icon: Upload },
  { id: 'preview', Icon: Eye },
  { id: 'print', Icon: Printer },
];

// Tailwind lg
const DESKTOP_QUERY = '(min-width: 1024px)';

function subscribeViewport(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener('change', onChange);
  window.addEventListener('resize', onChange);
  return () => {
    mq.removeEventListener('change', onChange);
    window.removeEventListener('resize', onChange);
  };
}

const isDesktopViewport = () => window.matchMedia(DESKTOP_QUERY).matches;

const DESKTOP_GRID =
  'grid flex-1 grid-cols-[300px_minmax(0,1fr)] grid-rows-[auto_1fr] xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] xl:grid-rows-1 gap-5 px-6 py-5 max-w-[1680px] w-full mx-auto';

const working = (s: AppState) =>
  s.mode === 'image'
    ? s.imageStatus === 'decoding' || s.imageStatus === 'preparing' || s.batchSolving
    : s.mode === 'mesh'
      ? s.meshLoading || s.meshSolving
      : s.solving;

const resultOf = (s: AppState) => (s.mode === 'image' ? s.batch : s.mode === 'mesh' ? s.meshPlan : s.recipe);

export function AppShell({ onCalibrate, ...panes }: Record<Pane, ReactNode> & { onCalibrate: () => void }) {
  const t = useT();
  const [pane, setPane] = useState<Pane>('preview');
  const desktop = useSyncExternalStore(subscribeViewport, isDesktopViewport);
  const busy = useAppStore(working);
  const result = useAppStore(resultOf);
  const scrolls = useRef<Record<Pane, number>>({ input: 0, preview: 0, print: 0 });
  const seen = useRef(result);
  if (desktop || pane === 'preview') seen.current = result;
  const fresh = !busy && result !== null && result !== seen.current;

  const show = (next: Pane) => {
    if (next === pane) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    scrolls.current[pane] = window.scrollY;
    setPane(next);
  };

  useLayoutEffect(() => {
    if (!desktop) window.scrollTo(0, scrolls.current[pane]);
  }, [pane, desktop]);

  // Panes stay mounted so dialogs and typed values survive
  return (
    <div className="min-h-screen flex flex-col">
      <TopBar desktop={desktop} onCalibrate={onCalibrate} />
      <main className={desktop ? DESKTOP_GRID : 'flex-1 px-3 py-3'}>
        {PANES.map(({ id }) => (
          <div
            key={id}
            className={
              desktop
                ? `flex flex-col gap-5 min-w-0 ${id === 'preview' ? 'row-span-2 xl:row-span-1' : ''}`
                : pane === id
                  ? 'flex flex-col gap-3 min-w-0'
                  : 'hidden'
            }
          >
            {panes[id]}
          </div>
        ))}
      </main>
      <ProjectFooter />
      {!desktop && (
        <nav
          aria-label={t('shell.tabs')}
          className="fixed bottom-0 inset-x-0 z-40 flex border-t border-white/5 bg-ink-900/90 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]"
        >
          {PANES.map(({ id, Icon }) => {
            const note = id !== 'preview' ? null : busy ? 'busy' : fresh ? 'fresh' : null;
            return (
              <button
                key={id}
                type="button"
                onClick={() => show(id)}
                aria-current={pane === id ? 'page' : undefined}
                className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-[11px] transition ${
                  pane === id ? 'text-accent-c' : 'text-ink-400'
                }`}
              >
                <span className="relative">
                  {note === 'busy' ? (
                    <Loader2 className="h-[18px] w-[18px] animate-spin" />
                  ) : (
                    <Icon className="h-[18px] w-[18px]" />
                  )}
                  {note === 'fresh' && <span className="absolute -top-0.5 -right-1.5 h-2 w-2 rounded-full bg-accent-c" />}
                </span>
                {t(`shell.tab.${id}`)}
                {note && <span className="sr-only">{t(`shell.tab.${note}`)}</span>}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}

function TopBar({ desktop, onCalibrate }: { desktop: boolean; onCalibrate: () => void }) {
  const resetAll = useAppStore((s) => s.resetAll);
  const advancedMode = useAppStore((s) => s.advancedMode);
  const setAdvancedMode = useAppStore((s) => s.setAdvancedMode);
  const lang = useAppStore((s) => s.lang);
  const setLang = useAppStore((s) => s.setLang);
  const mode = useAppStore((s) => s.mode);
  const [copied, setCopied] = useState(false);
  const { theme, toggle: toggleTheme } = useTheme();
  const t = useT();
  const without = mode === 'swatch' ? '' : `.${mode}`;

  const share = async () => {
    if (!(await copyShareUrl())) {
      toast(t('shell.share.failed'), { variant: 'error' });
      return;
    }
    toast(t(`shell.share.copied${without}`), { variant: 'success' });
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <header className="sticky [@media(max-height:520px)]:static top-0 z-30 border-b border-white/5 bg-ink-900/80 backdrop-blur-xl">
      <div className="flex items-center gap-1 min-[400px]:gap-3 px-2 sm:px-6 py-2.5">
        <div className="flex flex-1 items-center gap-2.5 min-w-0">
          <div className="relative h-8 w-8 rounded-lg overflow-hidden shrink-0 max-[359px]:hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-accent-c via-fuchsia-400 to-accent-m" />
            <div className="absolute inset-[3px] rounded-md bg-ink-950 flex items-center justify-center">
              <Layers className="h-4 w-4 text-white" strokeWidth={2.5} />
            </div>
          </div>
          <div className="flex flex-col leading-tight min-w-0">
            <h1 className="text-xs min-[400px]:text-sm font-semibold text-white truncate">ChromaStack3D</h1>
            {desktop ? (
              <>
                <span className="hidden xl:block text-[11px] text-ink-300 whitespace-nowrap">{t('shell.tagline')}</span>
                <span className="xl:hidden text-[11px] text-ink-300">{t('shell.tagline.short')}</span>
              </>
            ) : (
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={onCalibrate}
                className="flex items-center self-start gap-1 text-[11px] font-medium text-accent-c min-h-6 -mb-1"
              >
                <ScanLine className="h-3 w-3" />
                {t('cal.open')}
              </button>
            )}
          </div>
        </div>
        {desktop && <ModeToggle />}
        <div className="flex flex-1 items-center justify-end min-[400px]:gap-1 sm:gap-1.5">
          <BarButton
            Icon={SlidersHorizontal}
            text={t('shell.advanced')}
            tip={t(advancedMode ? 'shell.advanced.tipOn' : 'shell.advanced.tipOff')}
            pressed={advancedMode}
            onClick={() => setAdvancedMode(!advancedMode)}
          />
          <BarButton
            Icon={copied ? Check : Link2}
            text={t(copied ? 'shell.share.copied' : 'shell.share.label')}
            tip={t(`shell.share.copy${without}`)}
            onClick={share}
          />
          <BarButton
            Icon={Languages}
            tip={t('shell.lang.tip')}
            onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
          />
          <BarButton Icon={theme === 'dark' ? Sun : Moon} tip={t('shell.theme.toggle')} onClick={toggleTheme} />
          <BarButton
            Icon={RotateCcw}
            tip={t('shell.reset.tip')}
            onClick={() => {
              if (confirm(t('shell.reset.confirm'))) resetAll();
            }}
          />
          <GithubLink />
        </div>
      </div>
      {!desktop && (
        <div className="px-3 pb-2.5">
          <ModeToggle />
        </div>
      )}
    </header>
  );
}

function BarButton({
  Icon,
  text,
  tip,
  pressed,
  onClick,
}: {
  Icon: LucideIcon;
  text?: string;
  tip: string;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs transition ${
        pressed ? 'bg-accent-c/15 text-accent-c' : 'text-ink-300 hover:text-white hover:bg-white/5'
      }`}
      onClick={onClick}
      title={tip}
      aria-label={text ?? tip}
      aria-pressed={pressed}
    >
      <Icon className="h-4 w-4" />
      {text && <span className="hidden xl:inline whitespace-nowrap">{text}</span>}
    </button>
  );
}
