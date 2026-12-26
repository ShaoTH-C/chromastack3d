import { useId, useState } from 'react';
import { ArrowUpRight, Github, X } from 'lucide-react';
import { useT } from '../../i18n';
import { Dialog } from '../ui/Dialog';

export function GithubLink() {
  const t = useT();
  const label = t('shell.github');
  return (
    <a
      href="https://github.com/ShaoTH-C/chromastack3d"
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={label}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-300 hover:text-white hover:bg-white/5 transition"
    >
      <Github className="h-[18px] w-[18px]" aria-hidden="true" />
    </a>
  );
}

export function ProjectFooter() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const title = useId();
  const close = () => setOpen(false);
  return (
    <footer className="text-center text-[11px] text-ink-400 px-3 pt-1 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-3">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="px-2 py-1.5 hover:underline underline-offset-4"
      >
        {t('shell.licenses')}
      </button>
      <p>© 2026 BobShaoTH</p>
      {open && (
        <Dialog labelledBy={title} onClose={close} className="w-full max-w-[460px] text-left">
          <div className="flex items-center gap-2">
            <h2 id={title} className="h-section">{t('about.title')}</h2>
            <span className="pill">MIT</span>
            <button
              type="button"
              aria-label={t('common.close')}
              className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-white/10 text-ink-300 hover:text-white transition"
              onClick={close}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <Credits t={t} />
        </Dialog>
      )}
    </footer>
  );
}

export function Credits({ t }: { t: (key: string) => string }) {
  return (
    <div className="text-xs text-ink-200">
      <p className="mt-2 leading-relaxed">{t('about.summary')}</p>
      <h3 className="mt-4 border-t border-white/10 pt-4 font-semibold text-ink-50">{t('about.credits')}</h3>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
        <dt className="text-ink-400">{t('about.interface')}</dt>
        <dd>React, Zustand, react-colorful, Lucide</dd>
        <dt className="text-ink-400">{t('about.preview')}</dt>
        <dd>Three.js, React Three Fiber, Drei</dd>
        <dt className="text-ink-400">{t('about.files')}</dt>
        <dd>fflate, lz-string, Draco</dd>
        <dt className="text-ink-400">{t('about.filaments')}</dt>
        <dd>
          <a
            href="https://github.com/Neroued/ChromaPrint3D"
            target="_blank"
            rel="noreferrer"
            className="text-accent-c hover:underline underline-offset-4"
          >
            ChromaPrint3D
          </a>
          {' · '}Apache 2.0
        </dd>
        <dt className="text-ink-400">{t('about.fonts')}</dt>
        <dd>Inter, JetBrains Mono</dd>
        <dt className="text-ink-400">{t('about.samples')}</dt>
        <dd>CC0 1.0</dd>
      </dl>
      <a
        href="./licenses.txt"
        target="_blank"
        rel="noreferrer"
        className="mt-4 inline-flex items-center gap-1 py-1 font-medium text-accent-c hover:underline underline-offset-4"
      >
        {t('about.full')}
        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </div>
  );
}
