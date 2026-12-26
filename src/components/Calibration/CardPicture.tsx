import { linearToRgb, rgbToHex, type RGB } from '../../lib/color/conversion';
import type { Filament } from '../../lib/color/mixing';
import { cardMm, STACK_LAYERS, markRects, stackReflectance, type CardLayout } from '../../lib/calibration/card';

export interface PatchPaint {
  left: RGB;
  right?: RGB;
  flagged?: boolean;
}


export function CardPicture({
  layout,
  filaments,
  paint,
  label,
}: {
  layout: CardLayout;
  filaments: Map<string, Filament>;
  paint?: (PatchPaint | null)[];
  label: string;
}) {
  const { spec } = layout;
  const stackHex = (stack: string[]) => {
    const [r, g, b] = stackReflectance(stack, spec.baseId, filaments, undefined, cardMm(spec.nozzle));
    return rgbToHex(linearToRgb({ r, g, b }));
  };
  const white = stackHex(new Array<string>(STACK_LAYERS).fill(spec.baseId));
  const mark = stackHex(spec.mark);
  return (
    <svg
      viewBox={`-1 -1 ${layout.width + 2} ${layout.height + 2}`}
      className="w-full h-auto block"
      role="img"
      aria-label={label}
    >
      <rect x={0} y={0} width={layout.width} height={layout.height} rx={1.5} fill={white} stroke="rgba(128,128,140,0.55)" strokeWidth={0.4} />
      {markRects(layout).map((m, i) => (
        <rect key={`m${i}`} x={m.x0} y={m.y0} width={m.x1 - m.x0} height={m.y1 - m.y0} fill={mark} />
      ))}
      {layout.patches.map((p, i) => {
        const side = p.x1 - p.x0;
        const custom = paint?.[i];
        if (paint && !custom) {
          return (
            <rect key={i} x={p.x0 + 0.3} y={p.y0 + 0.3} width={side - 0.6} height={side - 0.6} fill="none" stroke="rgba(128,128,140,0.7)" strokeWidth={0.4} strokeDasharray="1.2 1" />
          );
        }
        const left = custom ? rgbToHex(custom.left) : stackHex(p.stack);
        return (
          <g key={i}>
            <rect x={p.x0} y={p.y0} width={side} height={side} fill={left} />
            {custom?.right && <rect x={p.x0 + side / 2} y={p.y0} width={side / 2} height={side} fill={rgbToHex(custom.right)} />}
            {custom?.flagged && <rect x={p.x0 - 0.5} y={p.y0 - 0.5} width={side + 1} height={side + 1} fill="none" stroke="#f43f5e" strokeWidth={0.7} />}
          </g>
        );
      })}
    </svg>
  );
}
