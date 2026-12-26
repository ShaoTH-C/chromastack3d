import { useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { Point2, Quad } from '../../lib/camera/homography';
import type { Photo } from '../../lib/camera/marks';
import type { CardReading } from '../../lib/camera/readCard';

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

const LOUPE = 112;

export function cardView(photo: Photo, marks: Quad | null): View {
  if (!marks) return { x: 0, y: 0, w: photo.width, h: photo.height };
  const xs = marks.map((p) => p.x);
  const ys = marks.map((p) => p.y);
  const pad = 0.22 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const x = Math.max(0, Math.floor(Math.min(...xs) - pad));
  const y = Math.max(0, Math.floor(Math.min(...ys) - pad));
  return {
    x,
    y,
    w: Math.min(photo.width, Math.ceil(Math.max(...xs) + pad)) - x,
    h: Math.min(photo.height, Math.ceil(Math.max(...ys) + pad)) - y,
  };
}

export function PhotoStage({
  photo,
  view,
  marks,
  reading,
  used,
  patchLabels,
  cornerLabels,
  highlight,
  onMove,
  onDrop,
  onToggle,
}: {
  photo: Photo;
  view: View;
  marks: Quad;
  reading: CardReading | null;
  used: boolean[];
  patchLabels: string[];
  cornerLabels: string[];
  highlight: boolean;
  onMove: (marks: Quad) => void;
  onDrop: (corner: number) => void;
  onToggle: (patch: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const grip = useRef<{ corner: number; dx: number; dy: number } | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const image = useMemo(() => {
    // Firefox reads (w, h, undefined) as (data, w, h) and throws
    const data = photo.p3
      ? new ImageData(photo.width, photo.height, { colorSpace: 'display-p3' })
      : new ImageData(photo.width, photo.height);
    data.data.set(photo.data);
    return data;
  }, [photo]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = view.w;
    canvas.height = view.h;
    canvas.getContext('2d')?.putImageData(image, -view.x, -view.y);
  }, [image, view]);

  const at = held === null ? null : marks[held];
  useEffect(() => {
    const ctx = loupeRef.current?.getContext('2d');
    if (!ctx || !at) return;
    const x = Math.round(at.x - LOUPE / 2);
    const y = Math.round(at.y - LOUPE / 2);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, LOUPE, LOUPE);
    ctx.putImageData(image, -x, -y, x, y, LOUPE, LOUPE);
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of [
      [LOUPE / 2 + 0.5, 0, LOUPE / 2 + 0.5, LOUPE / 2 - 8],
      [LOUPE / 2 + 0.5, LOUPE / 2 + 8, LOUPE / 2 + 0.5, LOUPE],
      [0, LOUPE / 2 + 0.5, LOUPE / 2 - 8, LOUPE / 2 + 0.5],
      [LOUPE / 2 + 8, LOUPE / 2 + 0.5, LOUPE, LOUPE / 2 + 0.5],
    ]) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    ctx.stroke();
  }, [image, at]);

  const toPhoto = (e: React.PointerEvent): Point2 => {
    const r = boxRef.current!.getBoundingClientRect();
    return {
      x: view.x + ((e.clientX - r.left) / r.width) * view.w,
      y: view.y + ((e.clientY - r.top) / r.height) * view.h,
    };
  };
  const move = (i: number, p: Point2) => {
    const next = marks.slice() as Quad;
    next[i] = {
      x: Math.min(view.x + view.w, Math.max(view.x, p.x)),
      y: Math.min(view.y + view.h, Math.max(view.y, p.y)),
    };
    onMove(next);
  };
  const letGo = (drop: boolean) => {
    const g = grip.current;
    grip.current = null;
    setHeld(null);
    if (g && drop) onDrop(g.corner);
  };
  const pts = (q: Quad) => q.map((p) => `${(p.x - view.x).toFixed(1)},${(p.y - view.y).toFixed(1)}`).join(' ');
  const stroke = Math.max(1, view.w / 420);
  const share = (p: Point2) => ({ x: (p.x - view.x) / view.w, y: (p.y - view.y) / view.h });

  return (
    <div
      ref={boxRef}
      className={`relative mx-auto select-none rounded-lg ${highlight ? 'outline outline-2 outline-accent-c' : ''}`}
      style={{
        width: `min(100%, calc(max(52vh, 220px) * ${(view.w / view.h).toFixed(4)}))`,
        boxShadow: '0 0 0 1px rgba(128,128,140,0.45)',
      }}
    >
      <canvas ref={canvasRef} className="block w-full h-auto rounded-lg" />
      <svg viewBox={`0 0 ${view.w} ${view.h}`} className="absolute inset-0 w-full h-full pointer-events-none">
        <polygon points={pts(marks)} fill="none" stroke="rgba(0,0,0,0.55)" strokeWidth={stroke * 2} />
        <polygon points={pts(marks)} fill="none" stroke="#22d3ee" strokeWidth={stroke} strokeDasharray={`${stroke * 4} ${stroke * 3}`} />
        {reading?.patches.map((p, i) => (
          <g key={i}>
            <polygon points={pts(p.outline)} fill="none" stroke="rgba(0,0,0,0.55)" strokeWidth={stroke * 2.4} />
            <polygon points={pts(p.outline)} fill="none" stroke={used[i] ? '#ffffff' : '#f43f5e'} strokeWidth={stroke * 1.2} />
          </g>
        ))}
      </svg>
      {reading?.patches.map((p, i) => {
        if (p.skip === 'unread') return null;
        const [x, y] = [p.outline.map((q) => share(q).x * 100), p.outline.map((q) => share(q).y * 100)];
        const [left, top] = [Math.min(...x), Math.min(...y)];
        const [w, h] = [Math.max(...x) - left, Math.max(...y) - top];
        const flagged = !!p.skip || !used[i];
        return (
          <button
            key={i}
            type="button"
            role="checkbox"
            aria-checked={used[i]}
            aria-label={patchLabels[i]}
            title={patchLabels[i]}
            tabIndex={flagged ? 0 : -1}
            className="absolute flex items-center justify-center outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            // reaches into the gutter, a finger needs the room
            style={{ left: `${left - w * 0.12}%`, top: `${top - h * 0.12}%`, width: `${w * 1.24}%`, height: `${h * 1.24}%` }}
            onClick={() => onToggle(i)}
          >
            {flagged && (
              <span
                className={`h-3.5 w-3.5 sm:h-4 sm:w-4 rounded-sm sm:rounded flex items-center justify-center shadow-[0_0_0_1.5px_rgba(0,0,0,0.7)] ${
                  used[i] ? 'bg-accent-c text-ink-950' : 'bg-white/90'
                }`}
              >
                {used[i] && <Check className="h-2.5 w-2.5 sm:h-3 sm:w-3" strokeWidth={3} />}
              </span>
            )}
          </button>
        );
      })}
      {marks.map((m, i) => (
        <button
          key={i}
          type="button"
          aria-label={cornerLabels[i]}
          title={cornerLabels[i]}
          className="group absolute h-11 w-11 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full cursor-grab active:cursor-grabbing touch-none outline-none"
          style={{ left: `${share(m).x * 100}%`, top: `${share(m).y * 100}%` }}
          onPointerDown={(e) => {
            const p = toPhoto(e);
            grip.current = { corner: i, dx: m.x - p.x, dy: m.y - p.y };
            setHeld(i);
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const g = grip.current;
            if (g?.corner !== i) return;
            const p = toPhoto(e);
            move(i, { x: p.x + g.dx, y: p.y + g.dy });
          }}
          onPointerUp={() => letGo(true)}
          onPointerCancel={() => letGo(false)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 1;
            const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
            if (!d) return;
            e.preventDefault();
            move(i, { x: m.x + d[0], y: m.y + d[1] });
          }}
        >
          <span className="h-7 w-7 rounded-full border-2 border-accent-c shadow-[0_0_0_1.5px_rgba(0,0,0,0.7),inset_0_0_0_1.5px_rgba(0,0,0,0.7)] group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-white" />
        </button>
      ))}
      {at && (
        <canvas
          ref={loupeRef}
          width={LOUPE}
          height={LOUPE}
          aria-hidden
          className="absolute z-10 rounded-full pointer-events-none"
          style={{
            width: LOUPE,
            height: LOUPE,
            left: `${share(at).x * 100}%`,
            top: `${share(at).y * 100}%`,
            transform: `translate(-50%, ${share(at).y > 0.45 ? `${-LOUPE - 36}px` : '36px'})`,
            boxShadow: '0 0 0 2px #22d3ee, 0 6px 18px rgba(0,0,0,0.5)',
          }}
        />
      )}
    </div>
  );
}
