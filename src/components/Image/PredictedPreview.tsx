import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { rgbToHex } from '../../lib/color/conversion';
import { binHeight } from '../../lib/export/heightmap';
import type { BatchBinRecipe, PaletteBin, QuantizedImage, SourceImage } from '../../lib/image/contract';
import { binPaths, fillBins, outlinesFor } from '../../lib/image/paintOutlines';
import { bandLayers, type StackGrid } from '../../lib/stackEdit';
import { layersText } from '../Export/planView';

interface Picked {
  cell: number;
  x: number;
  y: number;
}

const CHECKER = {
  dark: ['#1d1d25', '#2a2a34'],
  light: ['#ffffff', '#e2e2e8'],
} as const;
const CHECKER_PX = 8;

export function comparisonPixels(
  q: QuantizedImage,
  recipes: BatchBinRecipe[] | null,
): {
  original: Uint8ClampedArray<ArrayBuffer>;
  predicted: Uint8ClampedArray<ArrayBuffer>;
  binRgba: Uint8ClampedArray<ArrayBuffer>;
} {
  const { width: W, height: H, pixelToBin, originalRgba, alphaMask, bins } = q;
  const byId = new Map((recipes ?? []).map((r) => [r.binId, r]));
  const binRgba = new Uint8ClampedArray(bins.length * 4);
  bins.forEach((bin, i) => {
    const r = byId.get(bin.id);
    if (r && binHeight(bin.id, byId) === 0) return;
    const c = r?.predicted ?? bin.color;
    binRgba[i * 4] = Math.round(c.r * 255);
    binRgba[i * 4 + 1] = Math.round(c.g * 255);
    binRgba[i * 4 + 2] = Math.round(c.b * 255);
    binRgba[i * 4 + 3] = 255;
  });
  const original = new Uint8ClampedArray(originalRgba);
  const predicted = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    if (alphaMask && alphaMask[i] === 0) {
      original[o + 3] = 0;
      continue;
    }
    const b = pixelToBin[i] * 4;
    for (let k = 0; k < 4; k++) predicted[o + k] = binRgba[b + k];
  }
  return { original, predicted, binRgba };
}

function sourceCanvas(source: SourceImage | null, W: number, H: number): HTMLCanvasElement | null {
  if (!source || Math.abs(source.width * H - source.height * W) > 0.02 * source.width * H) return null;
  return toCanvas(new Uint8ClampedArray(source.rgba), source.width, source.height);
}

function toCanvas(rgba: Uint8ClampedArray<ArrayBuffer>, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')?.putImageData(new ImageData(rgba, w, h), 0, 0);
  return c;
}

function checkerPattern(ctx: CanvasRenderingContext2D, theme: 'dark' | 'light') {
  const [a, b] = CHECKER[theme];
  const tile = document.createElement('canvas');
  tile.width = tile.height = CHECKER_PX * 2;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;
  tctx.fillStyle = a;
  tctx.fillRect(0, 0, CHECKER_PX * 2, CHECKER_PX * 2);
  tctx.fillStyle = b;
  tctx.fillRect(0, 0, CHECKER_PX, CHECKER_PX);
  tctx.fillRect(CHECKER_PX, CHECKER_PX, CHECKER_PX, CHECKER_PX);
  return ctx.createPattern(tile, 'repeat');
}

const DPR_MAX = 3;
const KEY_STEP: Record<string, number> = {
  ArrowLeft: -0.02,
  ArrowDown: -0.02,
  ArrowRight: 0.02,
  ArrowUp: 0.02,
  PageDown: -0.1,
  PageUp: 0.1,
  Home: -1,
  End: 1,
};
const DRAG_PX = 4;

export function PredictedPreview() {
  const t = useT();
  const quantized = useAppStore((s) => s.quantized);
  const batch = useAppStore((s) => s.batch);
  const source = useAppStore((s) => s.sourceImage);
  const theme = useAppStore((s) => s.theme);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const down = useRef<{ x: number; moved: boolean } | null>(null);
  const [split, setSplit] = useState(0.5);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // a replaced colour keeps the cells
  const cells = quantized?.pixelToBin;
  const paths = useMemo(() => {
    if (!quantized) return null;
    const outlines = outlinesFor(quantized);
    return { outlines, bins: binPaths(outlines, quantized.bins.length) };
  }, [cells]);
  const layers = useMemo(() => {
    if (!quantized) return null;
    const { original, predicted, binRgba } = comparisonPixels(quantized, batch?.recipes ?? null);
    const { width: W, height: H } = quantized;
    return {
      original: toCanvas(original, W, H),
      predictedRgba: predicted,
      binRgba,
      W,
      H,
    };
  }, [quantized, batch]);

  const W = quantized?.width ?? 0;
  const H = quantized?.height ?? 0;
  const picture = useMemo(() => sourceCanvas(source, W, H), [source, W, H]);
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !W || !H) return;
    const measure = () => {
      const room = Math.max(120, container.clientWidth);
      const h = Math.min((room * H) / W, Math.max(240, window.innerHeight * 0.62));
      const next = { w: Math.round((h * W) / H), h: Math.round(h) };
      setSize((s) => (s.w === next.w && s.h === next.h ? s : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(container);
    window.addEventListener('resize', measure);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [W, H]);

  const labelOriginal = t('preview.original');
  const labelPredicted = t('preview.predicted');

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !layers || size.w === 0) return;
    const { w, h } = size;
    const dpr = Math.min(DPR_MAX, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pattern = checkerPattern(ctx, theme);
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
    }
    const x = w * split;
    if (x > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, x, h);
      ctx.clip();
      ctx.imageSmoothingEnabled = picture !== null && picture.width * 2 >= canvas.width;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(picture ?? layers.original, 0, 0, w, h);
      ctx.restore();
    }
    if (x < w) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, 0, w - x, h);
      ctx.clip();
      if (paths) fillBins(ctx, paths.bins, layers.binRgba, paths.outlines, w, h);
      ctx.restore();
    }

    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    const y = h / 2;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.beginPath();
    ctx.arc(x, y, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    for (const s of [-1, 1]) {
      ctx.moveTo(x + s * 3.5, y - 4);
      ctx.lineTo(x + s * 7.5, y);
      ctx.lineTo(x + s * 3.5, y + 4);
    }
    ctx.stroke();

    ctx.font = '12px system-ui, sans-serif';
    const tagWidth = (text: string) => ctx.measureText(text).width + 14;
    if (tagWidth(labelOriginal) + tagWidth(labelPredicted) + 24 > w) return;
    const tag = (text: string, right: boolean) => {
      const tw = tagWidth(text);
      const left = right ? w - tw - 8 : 8;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.beginPath();
      ctx.roundRect(left, 8, tw, 22, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.fillText(text, left + 7, 23);
    };
    tag(labelOriginal, false);
    tag(labelPredicted, true);
  }, [layers, paths, picture, size, split, theme, labelOriginal, labelPredicted]);

  const open = picked !== null;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (e.target !== canvasRef.current) setPicked(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const pick = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!layers || !quantized) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const px = Math.floor((x / rect.width) * layers.W);
    const py = Math.floor((y / rect.height) * layers.H);
    const cell = py * layers.W + px;
    const inside = px >= 0 && py >= 0 && px < layers.W && py < layers.H;
    if (!inside || layers.predictedRgba[cell * 4 + 3] === 0) return setPicked(null);
    const binAt = (c: number) => quantized.pixelToBin[c];
    if (e.pointerType !== 'mouse' && picked && binAt(picked.cell) === binAt(cell)) return setPicked(null);
    const left = rect.left - containerRef.current!.getBoundingClientRect().left;
    setPicked({ cell, x: left + x, y });
  };

  if (!quantized) return null;
  const bin = picked && quantized.bins[quantized.pixelToBin[picked.cell]];

  return (
    <div ref={containerRef} className="relative w-full">
      <canvas
        ref={canvasRef}
        role="slider"
        tabIndex={0}
        aria-label={t('preview.divider')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(split * 100)}
        onKeyDown={(e) => {
          const step = KEY_STEP[e.key];
          if (step === undefined) return;
          e.preventDefault();
          setSplit((s) => Math.max(0, Math.min(1, s + step)));
          setPicked(null);
        }}
        className="block mx-auto rounded-lg ring-1 ring-white/10 cursor-ew-resize select-none touch-pan-y"
        style={{ width: size.w, height: size.h }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          down.current = { x: e.clientX, moved: false };
        }}
        onPointerMove={(e) => {
          const d = down.current;
          if (d && (d.moved || Math.abs(e.clientX - d.x) > DRAG_PX)) {
            d.moved = true;
            const rect = e.currentTarget.getBoundingClientRect();
            setSplit(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
            setPicked(null);
          } else if (!d && e.pointerType === 'mouse') pick(e);
        }}
        onPointerUp={(e) => {
          if (down.current && !down.current.moved) pick(e);
          down.current = null;
        }}
        onPointerCancel={() => {
          down.current = null;
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') setPicked(null);
        }}
      />
      {picked && bin && <CellRecipe bin={bin} x={picked.x} y={picked.y} room={containerRef.current?.clientWidth ?? 0} />}
    </div>
  );
}

const TIP_W = 220;

function CellRecipe({ bin, x, y, room }: { bin: PaletteBin; x: number; y: number; room: number }) {
  const t = useT();
  const recipe = useAppStore((s) => s.batch?.recipes.find((r) => r.binId === bin.id));
  const filamentMap = useAppStore((s) => s.filamentMap);
  const settings = useAppStore((s) => s.settings);
  const baseFilamentId = useAppStore((s) => s.baseFilamentId);
  const layers = recipe?.layers ?? [];
  const grid: StackGrid = {
    step: settings.layerStep,
    nozzle: settings.nozzle,
    printFlipped: !!settings.printFlipped,
    hasBase: baseFilamentId !== null && layers[0]?.filamentId === baseFilamentId,
  };
  return (
    <div
      className="pointer-events-none absolute z-10 rounded-lg bg-ink-900/95 border border-white/10 px-3 py-2.5 text-xs text-ink-100 shadow-card"
      style={{ width: TIP_W, left: Math.max(0, x + 14 + TIP_W > room ? x - 14 - TIP_W : x + 14), top: Math.max(4, y - 40) }}
    >
      <div className="flex items-center gap-2 mb-1.5">
        <span className="flex h-4 w-8 rounded overflow-hidden ring-1 ring-white/10">
          <span className="flex-1" style={{ background: bin.hex }} />
          <span className="flex-1" style={{ background: recipe && rgbToHex(recipe.predicted) }} />
        </span>
        <span className="num">{bin.hex.toUpperCase()}</span>
        {recipe && <span className="num ml-auto">ΔE {recipe.deltaE.toFixed(1)}</span>}
      </div>
      {layers
        .map((l, i) => {
          const f = filamentMap.get(l.filamentId);
          return (
            <div key={i} className="flex items-center gap-2 text-ink-300">
              <span className="h-2.5 w-2.5 rounded-sm ring-1 ring-white/20 shrink-0" style={{ background: f?.hex }} />
              <span className="truncate">{f?.name ?? l.filamentId}</span>
              <span className="ml-auto shrink-0 tabular-nums">
                {layersText(bandLayers(layers, i, grid), t)}
              </span>
            </div>
          );
        })
        .reverse()}
    </div>
  );
}
