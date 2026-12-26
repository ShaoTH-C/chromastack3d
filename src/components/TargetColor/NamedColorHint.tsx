import { useMemo } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { nearestNamedColor } from '../../lib/color/lookup';
import { hexToRgb, rgbToLab } from '../../lib/color/conversion';
import { deltaE2000 } from '../../lib/color/deltaE';
import { useNamedColors } from './useNamedColors';

const MAX_DELTA_E = 8;

export function NamedColorHint() {
  const lang = useAppStore((s) => s.lang);
  const target = useAppStore((s) => s.targetColor);
  const colors = useNamedColors();
  const near = useMemo(() => {
    const c = nearestNamedColor(target, colors);
    return c && deltaE2000(rgbToLab(target), rgbToLab(hexToRgb(c.hex))) <= MAX_DELTA_E ? c : null;
  }, [target, colors]);
  if (!near) return null;
  const note = (lang === 'zh' && near.zh) || near.desc;
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-2 text-[11px] text-ink-300">
      <span className="h-3.5 w-3.5 rounded ring-1 ring-white/10" style={{ background: near.hex }} />
      <span>
        ≈ {near.name}
        {note && ` ${note}`}
      </span>
    </p>
  );
}
