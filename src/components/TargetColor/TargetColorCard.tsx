import { useState } from 'react';
import { HexColorPicker } from 'react-colorful';
import { Sparkles, Crosshair, Pipette, Search } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Dialog } from '../ui/Dialog';
import { useT } from '../../i18n';
import { parseHex, rgbToLab } from '../../lib/color/conversion';
import { NamedColorPicker } from './NamedColorPicker';
import { NamedColorHint } from './NamedColorHint';

// Desktop Chrome and Edge only
type ScreenPicker = new () => { open: () => Promise<{ sRGBHex: string }> };
const screenPicker = () =>
  typeof window === 'undefined' ? undefined : (window as unknown as { EyeDropper?: ScreenPicker }).EyeDropper;

export function TargetColorCard() {
  const t = useT();
  const targetHex = useAppStore((s) => s.targetHex);
  const targetColor = useAppStore((s) => s.targetColor);
  const setTargetHex = useAppStore((s) => s.setTargetHex);
  const pushRecent = useAppStore((s) => s.pushRecentTarget);
  const recents = useAppStore((s) => s.recentTargets);
  const [open, setOpen] = useState(true);
  const [showNamed, setShowNamed] = useState(false);
  const closePicker = () => setShowNamed(false);
  const EyeDropper = screenPicker();

  const pickFromScreen = async () => {
    if (!EyeDropper) return;
    try {
      const hex = parseHex((await new EyeDropper().open()).sRGBHex);
      if (!hex) return;
      setTargetHex(hex);
      pushRecent(hex);
    } catch (err) {
      // Esc
      if (!(err instanceof DOMException && err.name === 'AbortError')) throw err;
    }
  };

  const { r, g, b } = targetColor;
  const lab = rgbToLab(targetColor);

  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-5 whitespace-nowrap">
        <div className="flex items-center gap-2.5">
          <Crosshair className="h-4 w-4 text-accent-c" />
          <h2 className="h-section">{t('target.title')}</h2>
        </div>
        <div className="flex items-center gap-1">
          <button
            className="text-[11px] text-ink-400 hover:text-ink-100 inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-white/5 transition"
            onClick={() => setShowNamed(true)}
            title={t('target.search')}
          >
            <Search className="h-3 w-3" />
            {t('target.names')}
          </button>
          <button
            className="text-[11px] text-ink-400 hover:text-ink-100 px-2 py-1 rounded-md hover:bg-white/5 transition"
            onClick={() => setOpen((o) => !o)}
          >
            {t(open ? 'common.hide' : 'common.show')}
          </button>
        </div>
      </div>
      {showNamed && (
        <Dialog high label={t('target.search')} onClose={closePicker} className="p-0 w-full max-w-[420px] overflow-hidden">
          <NamedColorPicker
            onPick={(hex) => {
              setTargetHex(hex);
              pushRecent(hex);
              closePicker();
            }}
          />
        </Dialog>
      )}

      <div
        className="h-16 rounded-2xl shadow-glow ring-1 ring-white/10"
        style={{ background: targetHex }}
      />
      <dl className="mt-4 space-y-1">
        <Stat label="RGB" value={[r, g, b].map((v) => Math.round(v * 255)).join(' ')} />
        <Stat label="Lab" value={[lab.l, lab.a, lab.b].map((v) => v.toFixed(1)).join(' ')} />
      </dl>

      <NamedColorHint />

      {open && (
        <>
          <div className="mt-4 picker-wrap">
            <HexColorPicker
              color={targetHex}
              onChange={(c) => setTargetHex(c)}
              onMouseUp={() => pushRecent(targetHex)}
              onTouchEnd={() => pushRecent(targetHex)}
              style={{ width: '100%', height: '180px' }}
            />
          </div>
          <div className="mt-3 flex items-center gap-2">
            <HexInput
              value={targetHex}
              onCommit={(hex) => {
                setTargetHex(hex);
                pushRecent(hex);
              }}
            />
            {EyeDropper && (
              <button
                className="btn"
                title={t('target.fromScreen')}
                aria-label={t('target.fromScreen')}
                onClick={pickFromScreen}
              >
                <Pipette className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              className="btn"
              title={t('target.random')}
              aria-label={t('target.random')}
              onClick={() => {
                const h = Math.floor(Math.random() * 360);
                const s = 55 + Math.random() * 35;
                const l = 35 + Math.random() * 35;
                const hex = hslToHex(h, s, l);
                setTargetHex(hex);
                pushRecent(hex);
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-5">
            <div className="label mb-2">{t('target.recent')}</div>
            <div className="grid grid-cols-8 gap-1.5">
              {recents.slice(0, 16).map((hex) => (
                <button
                  key={hex}
                  onClick={() => setTargetHex(hex)}
                  className="aspect-square rounded-md ring-1 ring-white/10 hover:ring-white/30 hover:-translate-y-px transition"
                  style={{ background: hex }}
                  title={hex}
                />
              ))}
            </div>
          </div>
        </>
      )}

      <style>{`
        .picker-wrap .react-colorful {
          border-radius: 12px;
          overflow: hidden;
          box-shadow: 0 12px 30px -16px rgba(0,0,0,0.7);
        }
        .picker-wrap .react-colorful__saturation {
          border-radius: 0;
        }
        .picker-wrap .react-colorful__hue {
          height: 14px;
        }
        @media (pointer: coarse) {
          .picker-wrap {
            padding: 0 24px;
          }
          .picker-wrap .react-colorful__hue {
            height: 28px;
          }
        }
      `}</style>
    </div>
  );
}

function HexInput({ value, onCommit }: { value: string; onCommit: (hex: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className="input flex-1 min-w-0 num"
      aria-label="HEX"
      spellCheck={false}
      maxLength={9}
      value={draft ?? value}
      onChange={(e) => {
        setDraft(e.target.value);
        const hex = parseHex(e.target.value);
        if (hex && hex !== value) onCommit(hex);
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        const hex = parseHex(draft ?? '', true);
        if (hex) onCommit(hex);
        setDraft(null);
      }}
    />
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 whitespace-nowrap">
      <dt className="label normal-case">{label}</dt>
      <dd className="num text-xs text-ink-50">{value}</dd>
    </div>
  );
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100; l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}
