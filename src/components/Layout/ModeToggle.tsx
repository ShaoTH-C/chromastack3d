import { Box, Image as ImageIcon, Palette } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';

const MODES = [
  { id: 'swatch', Icon: Palette },
  { id: 'image', Icon: ImageIcon },
  { id: 'mesh', Icon: Box },
] as const;

export function ModeToggle() {
  const mode = useAppStore((s) => s.mode);
  const setMode = useAppStore((s) => s.setMode);
  const t = useT();
  return (
    <div
      role="group"
      aria-label={t('mode.group')}
      className="flex w-full lg:w-auto bg-ink-900/70 rounded-xl p-1 ring-1 ring-white/5 text-[13px] font-medium"
    >
      {MODES.map(({ id, Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={mode === id}
          className={`flex-1 lg:flex-none flex items-center justify-center gap-1.5 px-1 sm:px-4 py-1.5 rounded-lg whitespace-nowrap transition ${
            mode === id ? 'bg-white/15 text-white' : 'text-ink-300 hover:text-white'
          }`}
          onClick={() => setMode(id)}
        >
          <Icon className="h-4 w-4" />
          {t(`mode.${id}`)}
        </button>
      ))}
    </div>
  );
}
