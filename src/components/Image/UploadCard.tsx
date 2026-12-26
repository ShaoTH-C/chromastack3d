import { lazy, Suspense, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Crop, ImageUp, Loader2, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { touchScreen } from '../../hooks/useDialogFocus';
import { loadImage, removeImage } from '../../hooks/useImagePipeline';
import type { SourceImage } from '../../lib/image/contract';
import { gridSize, minRegionCells } from '../../lib/image/gridSize';
import { defaultGrid, finestPitch, PALETTE_MAX } from '../../store/defaults';
import { fill } from '../Export/planView';
import { toast } from '../Layout/Toast';
import { CornerButton } from '../ui/CornerButton';

const PictureEditor = lazy(() => import('./PictureEditor'));

export const CHECKER = {
  backgroundImage: 'repeating-conic-gradient(rgba(128,128,128,0.28) 0% 25%, transparent 0% 50%)',
  backgroundSize: '12px 12px',
};

const thumbs = new WeakMap<SourceImage, string>();

function thumbnail(src: SourceImage): string {
  const hit = thumbs.get(src);
  if (hit) return hit;
  const full = document.createElement('canvas');
  full.width = src.width;
  full.height = src.height;
  full.getContext('2d', { willReadFrequently: true })?.putImageData(new ImageData(new Uint8ClampedArray(src.rgba), src.width, src.height), 0, 0);
  const s = Math.min(1, 320 / Math.max(src.width, src.height));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(src.width * s));
  out.height = Math.max(1, Math.round(src.height * s));
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(full, 0, 0, out.width, out.height);
  }
  const url = out.toDataURL('image/png');
  thumbs.set(src, url);
  return url;
}

// useFileDrop opens the file, this only lights up
export function ImageDropZone({ className = '', children }: { className?: string; children: ReactNode }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <>
      <div
        role="button"
        tabIndex={0}
        aria-label={t('upload.dragDrop')}
        onClick={(e) => e.detail < 2 && input.current?.click()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          input.current?.click();
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) return setOver(true);
          e.preventDefault();
          e.dataTransfer.dropEffect = 'none';
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={() => setOver(false)}
        className={[
          'rounded-xl border-2 border-dashed transition-colors cursor-pointer',
          'flex flex-col items-center justify-center text-center',
          over
            ? 'border-accent-c/60 bg-accent-c/10'
            : 'border-white/10 bg-ink-900/30 hover:border-white/30 hover:bg-ink-900/50',
          className,
        ].join(' ')}
      >
        {children}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void loadImage(file, file.name);
          e.target.value = '';
        }}
      />
    </>
  );
}

export function ImageStatusLine() {
  const t = useT();
  const status = useAppStore((s) => s.imageStatus);
  const error = useAppStore((s) => s.imageError);
  if (status === 'error' && error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-rose-400">
        {t(error)}
        {error === 'upload.error.network' && (
          <button type="button" className="btn !py-1 !px-2 !text-[11px]" onClick={() => window.location.reload()}>
            {t('error.reload')}
          </button>
        )}
      </div>
    );
  }
  if (status !== 'decoding' && status !== 'preparing') return null;
  return (
    <div className="flex items-center gap-1.5 text-xs text-ink-300" aria-live="polite">
      <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-c" />
      {t(status === 'decoding' ? 'upload.decoding' : 'upload.preparing')}
    </div>
  );
}

export function UploadCard() {
  const t = useT();
  const source = useAppStore((s) => s.sourceImage);
  const original = useAppStore((s) => s.originalImage);
  const quantized = useAppStore((s) => s.quantized);
  const paletteSize = useAppStore((s) => s.paletteSize);
  const setPaletteSize = useAppStore((s) => s.setPaletteSize);
  const advanced = useAppStore((s) => s.advancedMode);
  const pitch = useAppStore((s) => s.printPitch);
  const setPrintPitch = useAppStore((s) => s.setPrintPitch);
  const nozzle = useAppStore((s) => s.settings.nozzle);
  const minRegion = useAppStore((s) => s.minRegionMm2);
  const setMinRegion = useAppStore((s) => s.setMinRegionMm2);
  const cellMm = useAppStore((s) => gridSize(s.physicalWidth, s.physicalHeight, s.printPitch).cellMm);
  const thumb = useMemo(() => (source ? thumbnail(source) : null), [source]);
  const id = useId();
  const [editing, setEditing] = useState(false);
  const file = original ?? source;

  // on a desktop the empty page is the drop zone
  return (
    <div className={`card ${source ? '' : 'lg:hidden'}`}>
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2 min-w-0">
          <ImageUp className="h-4 w-4 text-accent-c shrink-0" />
          <h2 className="h-section truncate">{t('upload.header')}</h2>
        </div>
        {file && (
          <span className="pill num shrink-0">
            {file.fileWidth ?? file.width}×{file.fileHeight ?? file.height}
          </span>
        )}
      </div>

      <div className="relative">
        <ImageDropZone className={source ? 'p-3 gap-2' : 'min-h-[132px] p-4'}>
          {source && thumb ? (
            <>
              <img
                src={thumb}
                alt={source.name ?? t('upload.header')}
                draggable={false}
                className="max-h-36 max-w-full min-h-[24px] min-w-[24px] object-contain rounded-md ring-1 ring-white/10"
                style={CHECKER}
              />
              <div className="w-full min-w-0">
                <div className="text-xs text-ink-100 truncate">{source.name ?? t('upload.unnamed')}</div>
                <div className="text-[11px] text-ink-400">{t('upload.replace')}</div>
              </div>
            </>
          ) : (
            <>
              <ImageUp className="h-6 w-6 text-ink-300 mb-2" />
              <div className="text-sm text-ink-100">{t(touchScreen() ? 'upload.choose' : 'upload.dragDrop')}</div>
              <div className="text-[11px] text-ink-400 mt-1">{t('upload.formats')}</div>
            </>
          )}
        </ImageDropZone>
        {source && (
          <CornerButton
            label={t('upload.remove')}
            onClick={() => toast(t('upload.removed'), { action: { label: t('ams.undo'), run: removeImage() } })}
          >
            <X className="h-3 w-3" />
          </CornerButton>
        )}
      </div>

      <div className="mt-2 min-h-[20px] flex items-start gap-2">
        <div className="flex-1 min-w-0 pt-1">
          <ImageStatusLine />
        </div>
        {source && (
          <button type="button" className="btn shrink-0 !py-1.5 !text-[11px]" onClick={() => setEditing(true)}>
            <Crop className="h-3.5 w-3.5 text-accent-c" />
            {t('editor.title')}
          </button>
        )}
      </div>
      {editing && (
        <Suspense fallback={null}>
          <PictureEditor onClose={() => setEditing(false)} />
        </Suspense>
      )}

      <div className="mt-2">
        <div className="flex items-center justify-between text-xs">
          <label className="text-ink-300" htmlFor={`${id}-k`}>
            {t('upload.paletteSize')}
          </label>
          <span className="text-ink-200 num">{paletteSize}</span>
        </div>
        <input
          id={`${id}-k`}
          type="range"
          min={2}
          max={PALETTE_MAX}
          step={1}
          value={paletteSize}
          onChange={(e) => setPaletteSize(parseInt(e.target.value, 10))}
          className="mt-1 w-full accent-accent-c"
        />
      </div>

      {advanced && (
        <div className="mt-4 pt-4 border-t border-white/5 space-y-3">
          {quantized && (
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-ink-300">{t('upload.grid')}</span>
              <span className="num text-ink-200">
                {quantized.width} × {quantized.height}
              </span>
            </div>
          )}
          <RangeRow
            id={`${id}-pitch`}
            label={t('upload.pitch')}
            value={pitch}
            min={finestPitch(nozzle)}
            max={1}
            step={0.05}
            unit="mm"
            digits={2}
            onChange={setPrintPitch}
          />
          <RangeRow
            id={`${id}-region`}
            label={t('upload.minRegion')}
            value={minRegion}
            min={0}
            max={4 * defaultGrid(nozzle).minRegionMm2}
            step={0.25}
            unit="mm²"
            digits={2}
            note={fill(t('upload.minCells'), { n: minRegionCells(minRegion, cellMm) })}
            onChange={setMinRegion}
          />
        </div>
      )}
    </div>
  );
}

function RangeRow(props: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  digits: number;
  note?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between text-xs">
        <label className="text-ink-300" htmlFor={props.id}>
          {props.label}
        </label>
        <span className="text-ink-200 tabular-nums">
          {props.value.toFixed(props.digits)} {props.unit}
          {props.note && ` · ${props.note}`}
        </span>
      </div>
      <input
        id={props.id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(parseFloat(e.target.value))}
        className="mt-1 w-full accent-accent-c"
      />
    </div>
  );
}

export default UploadCard;
