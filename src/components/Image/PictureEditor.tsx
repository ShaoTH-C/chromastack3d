import {
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Crop, FlipHorizontal2, RectangleHorizontal, RectangleVertical, RotateCcw, RotateCw, X } from 'lucide-react';
import { fitPrintSize, useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { removeBackground } from '../../lib/image/background';
import type { SourceImage } from '../../lib/image/contract';
import {
  FULL_FRAME,
  fitFrame,
  guessRatio,
  isFullFrame,
  mirrorFrame,
  moveFrame,
  ratioOf,
  resizeFrame,
  turnFrame,
  type Frame,
  type Handle,
  type RatioChoice,
} from '../../lib/image/cropFrame';
import { fitSourceSize, peakAlpha } from '../../lib/image/decode';
import { NO_EDITS, applyEdits, cropImage, sameEdits, turnImage, type PictureEdits } from '../../lib/image/edits';
import { resampleArea } from '../../lib/image/prepare';
import { printableLightness } from '../../lib/image/spoolRange';
import { adjustTone, fitTone, lightnessSpan } from '../../lib/image/tone';
import { toast } from '../Layout/Toast';
import { Dialog } from '../ui/Dialog';
import { Slider } from '../ui/controls';
import { CHECKER } from './UploadCard';

const PREVIEW_SIDE = 600;
const TOLERANCE = 12;
const FREE: RatioChoice = { kind: 'free', upright: false };
const CHOICES: RatioChoice['kind'][] = ['free', 'original', '1:1', '4:3', '3:2', '16:9'];

function previewOf(img: SourceImage): SourceImage {
  const { width, height } = fitSourceSize(img.width, img.height, PREVIEW_SIDE);
  if (width === img.width && height === img.height) return img;
  return { rgba: resampleArea(img, width, height), width, height };
}

const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;

const chip = (on: boolean) =>
  `px-2 py-1.5 rounded-md text-xs tabular-nums border transition ${
    on ? 'bg-white/10 text-white border-white/20' : 'bg-ink-900/60 text-ink-300 border-white/5 hover:text-white'
  }`;

export default function PictureEditor({ onClose }: { onClose: () => void }) {
  const current = useAppStore((s) => s.originalImage);
  const [opened] = useState(() => {
    const s = useAppStore.getState();
    return { original: s.originalImage, edits: s.pictureEdits };
  });
  useEffect(() => {
    if (current !== opened.original) onClose();
  }, [current, opened, onClose]);
  if (!opened.original) return null;
  return <Editor original={opened.original} start={opened.edits} onClose={onClose} />;
}

function Editor({ original, start, onClose }: { original: SourceImage; start: PictureEdits; onClose: () => void }) {
  const t = useT();
  const titleId = useId();
  const toleranceRow = useRef<HTMLDivElement>(null);
  const loaded = useAppStore((s) => s.amsSlots.some(Boolean));
  const [edits, setEdits] = useState(start);
  const quarter = edits.turns % 2 === 1;
  const picture = quarter ? original.height / original.width : original.width / original.height;
  const [choice, setChoice] = useState<RatioChoice>(() =>
    start.crop ? guessRatio((start.crop.w / start.crop.h) * picture, picture) : FREE,
  );

  const base = useMemo(() => previewOf(original), [original]);
  const turned = useMemo(() => turnImage(base, edits.turns, edits.mirror), [base, edits.turns, edits.mirror]);
  const { background, brightness, contrast, saturation } = useDeferredValue(edits);
  const cut = useMemo(
    () => (background === null ? turned : removeBackground(turned, background)),
    [turned, background],
  );
  const shown = useMemo(
    () => adjustTone(cut, { brightness, contrast, saturation }),
    [cut, brightness, contrast, saturation],
  );

  const frame = edits.crop ?? FULL_FRAME;
  const ratio = ratioOf(choice, picture);
  const dirty = !sameEdits(edits, start);
  const fixed = choice.kind !== 'free' && choice.kind !== 'original' && choice.kind !== '1:1';

  const setFrame = (f: Frame) => setEdits((e) => ({ ...e, crop: isFullFrame(f) ? null : f }));
  const pick = (next: RatioChoice) => {
    setChoice(next);
    const r = ratioOf(next, picture);
    if (r !== null) setFrame(fitFrame(frame, r / picture));
  };
  const turn = (clockwise: boolean) => {
    setEdits((e) => ({
      ...e,
      // turns count backwards on a mirrored picture
      turns: ((e.turns + (clockwise !== e.mirror ? 1 : 3)) % 4) as PictureEdits['turns'],
      crop: e.crop && turnFrame(e.crop, clockwise),
    }));
    if (fixed) setChoice({ ...choice, upright: !choice.upright });
  };
  const fit = () => {
    const range = printableLightness(useAppStore.getState());
    const span = lightnessSpan(edits.crop ? cropImage(cut, edits.crop) : cut);
    if (!range || !span) return;
    const tone = fitTone(span, range);
    setEdits((e) => ({ ...e, ...tone }));
    if (!tone.brightness && !tone.contrast) toast(t('editor.fit.fine'));
  };
  const apply = () => {
    const result = applyEdits(original, edits);
    if (peakAlpha(result.rgba) < 128) {
      toast(t('editor.empty'), { variant: 'error' });
      return;
    }
    const s = useAppStore.getState();
    const before = s.sourceImage;
    const long = Math.max(s.physicalWidth, s.physicalHeight);
    const shape = result.width / result.height;
    const keepSize = !!before && Math.abs((before.width / before.height) / shape - 1) < 0.005;
    s.setSourceImage(result, { original, edits, keepSize });
    if (!keepSize) {
      const size = fitPrintSize(shape < 1 ? { height: long } : { width: long }, long, long, result);
      s.setPhysicalSize(size.physicalWidth, size.physicalHeight);
    }
    onClose();
  };

  return (
    <Dialog
      labelledBy={titleId}
      keepOpen={dirty}
      onClose={onClose}
      className="p-0 w-full max-w-4xl h-[calc(100dvh-1.5rem)] sm:h-[min(42rem,calc(100dvh-2rem))] flex flex-col overflow-hidden"
    >
      <div className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
        <Crop className="h-4 w-4 text-accent-c" />
        <h3 id={titleId} className="text-sm font-semibold">
          {t('editor.title')}
        </h3>
        <button
          type="button"
          className="ml-auto -m-1.5 p-1.5 text-ink-400 hover:text-white"
          onClick={onClose}
          aria-label={t('common.close')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col landscape:flex-row border-y border-white/5">
        <Stage
          image={shown}
          frame={frame}
          ratio={ratio === null ? null : ratio / picture}
          label={t('editor.frame')}
          onFrame={setFrame}
        />
        <div className="shrink-0 portrait:max-h-[46dvh] landscape:w-80 overflow-y-auto scrollbar-thin px-4 py-3.5 space-y-5 border-t landscape:border-t-0 landscape:border-l border-white/5">
          <section>
            <h4 className="text-xs font-medium text-ink-200 mb-2">{t('editor.crop')}</h4>
            <div className="flex flex-wrap gap-1.5">
              {CHOICES.map((kind) => {
                const on = choice.kind === kind;
                const text =
                  kind === 'free' || kind === 'original'
                    ? t(`editor.ratio.${kind}`)
                    : on && choice.upright
                      ? kind.split(':').reverse().join(':')
                      : kind;
                const tall = on ? choice.upright : (frame.w / frame.h) * picture < 1;
                return (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={on}
                    className={chip(on)}
                    onClick={() => pick({ kind, upright: kind !== 'free' && kind !== 'original' && kind !== '1:1' && tall })}
                  >
                    {text}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex gap-1.5">
              <IconButton label={t('editor.turnLeft')} onClick={() => turn(false)}>
                <RotateCcw className="h-4 w-4" />
              </IconButton>
              <IconButton label={t('editor.turnRight')} onClick={() => turn(true)}>
                <RotateCw className="h-4 w-4" />
              </IconButton>
              <IconButton
                label={t('editor.mirror')}
                onClick={() => setEdits((e) => ({ ...e, mirror: !e.mirror, crop: e.crop && mirrorFrame(e.crop) }))}
              >
                <FlipHorizontal2 className="h-4 w-4" />
              </IconButton>
              <IconButton
                label={t('editor.ratio.swap')}
                disabled={!fixed}
                onClick={() => pick({ ...choice, upright: !choice.upright })}
              >
                {choice.upright ? <RectangleHorizontal className="h-4 w-4" /> : <RectangleVertical className="h-4 w-4" />}
              </IconButton>
            </div>
          </section>

          <section className="space-y-3">
            <h4 className="text-xs font-medium text-ink-200">{t('editor.tone')}</h4>
            <Slider
              label={t('editor.brightness')}
              value={edits.brightness}
              text={signed(edits.brightness)}
              min={-1}
              max={1}
              step={0.01}
              onChange={(v) => setEdits((e) => ({ ...e, brightness: v }))}
            />
            <Slider
              label={t('editor.contrast')}
              value={edits.contrast}
              text={signed(edits.contrast)}
              min={-1}
              max={1}
              step={0.01}
              onChange={(v) => setEdits((e) => ({ ...e, contrast: v }))}
            />
            <Slider
              label={t('editor.saturation')}
              value={edits.saturation}
              text={signed(edits.saturation)}
              min={-1}
              max={1}
              step={0.01}
              onChange={(v) => setEdits((e) => ({ ...e, saturation: v }))}
            />
            <button
              type="button"
              className="btn w-full !py-1.5 !text-xs"
              disabled={!loaded}
              title={t(loaded ? 'editor.fit.tip' : 'mesh.error.noFilament')}
              onClick={fit}
            >
              {t('editor.fit')}
            </button>
          </section>

          <section className="space-y-3">
            <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-ink-200">
              <input
                type="checkbox"
                className="accent-accent-c"
                checked={edits.background !== null}
                onChange={(e) => {
                  const on = e.target.checked;
                  setEdits((s) => ({ ...s, background: on ? TOLERANCE : null }));
                  if (on) requestAnimationFrame(() => toleranceRow.current?.scrollIntoView({ block: 'nearest' }));
                }}
              />
              {t('editor.background.remove')}
            </label>
            {edits.background !== null && (
              <div ref={toleranceRow}>
                <Slider
                  label={t('editor.background.tolerance')}
                  value={edits.background}
                  text={String(edits.background)}
                  min={2}
                  max={40}
                  step={1}
                  onChange={(v) => setEdits((e) => ({ ...e, background: v }))}
                />
              </div>
            )}
          </section>
        </div>
      </div>

      <div className="flex items-center gap-2 px-4 py-3 whitespace-nowrap">
        <button
          type="button"
          className="btn !py-1.5"
          disabled={sameEdits(edits, NO_EDITS)}
          onClick={() => {
            setEdits(NO_EDITS);
            setChoice(FREE);
          }}
        >
          {t('editor.reset')}
        </button>
        <button type="button" className="btn !py-1.5 ml-auto" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button type="button" className="btn-primary !py-1.5" disabled={!dirty} onClick={apply}>
          {t('editor.apply')}
        </button>
      </div>
    </Dialog>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className="btn !p-2" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

const PAD = 20;

function Stage({
  image,
  frame,
  ratio,
  label,
  onFrame,
}: {
  image: SourceImage;
  frame: Frame;
  ratio: number | null;
  label: string;
  onFrame: (f: Frame) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () =>
      setRoom((r) => (r.w === el.clientWidth && r.h === el.clientHeight ? r : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = image.width;
    c.height = image.height;
    c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(image.rgba), image.width, image.height), 0, 0);
  }, [image]);

  const scale = Math.min((room.w - 2 * PAD) / image.width, (room.h - 2 * PAD) / image.height);
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));

  return (
    <div ref={box} className="relative flex-1 min-h-[150px] min-w-0 overflow-hidden select-none bg-ink-900/60">
      <div
        className="absolute"
        style={{
          width: w,
          height: h,
          left: (room.w - w) / 2,
          top: (room.h - h) / 2,
          visibility: room.w > 0 ? 'visible' : 'hidden',
          ...CHECKER,
        }}
      >
        <canvas
          ref={canvas}
          className="block w-full h-full"
          style={{ imageRendering: scale > 2 ? 'pixelated' : undefined }}
        />
        <CropFrame frame={frame} ratio={ratio} width={w} height={h} label={label} onChange={onFrame} />
      </div>
    </div>
  );
}

const GRIP = 32;
const FRAME_MIN = 24;

const OUT = -GRIP / 2;
const IN = GRIP / 2;
const BAR_H = 'h-1 w-5 rounded-full';
const BAR_V = 'h-5 w-1 rounded-full';
const DOT = 'h-2.5 w-2.5 rounded-sm';

// corners last, they go on top of the edges
const GRIPS: { handle: Handle; cursor: string; mark: string; box: CSSProperties }[] = [
  { handle: 'n', cursor: 'cursor-ns-resize', mark: BAR_H, box: { left: IN, right: IN, top: OUT, height: GRIP } },
  { handle: 's', cursor: 'cursor-ns-resize', mark: BAR_H, box: { left: IN, right: IN, bottom: OUT, height: GRIP } },
  { handle: 'w', cursor: 'cursor-ew-resize', mark: BAR_V, box: { top: IN, bottom: IN, left: OUT, width: GRIP } },
  { handle: 'e', cursor: 'cursor-ew-resize', mark: BAR_V, box: { top: IN, bottom: IN, right: OUT, width: GRIP } },
  { handle: 'nw', cursor: 'cursor-nwse-resize', mark: DOT, box: { top: OUT, left: OUT, width: GRIP, height: GRIP } },
  { handle: 'ne', cursor: 'cursor-nesw-resize', mark: DOT, box: { top: OUT, right: OUT, width: GRIP, height: GRIP } },
  { handle: 'sw', cursor: 'cursor-nesw-resize', mark: DOT, box: { bottom: OUT, left: OUT, width: GRIP, height: GRIP } },
  { handle: 'se', cursor: 'cursor-nwse-resize', mark: DOT, box: { bottom: OUT, right: OUT, width: GRIP, height: GRIP } },
];

const ARROWS: Record<string, number[]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function CropFrame({
  frame,
  ratio,
  width,
  height,
  label,
  onChange,
}: {
  frame: Frame;
  ratio: number | null;
  width: number;
  height: number;
  label: string;
  onChange: (f: Frame) => void;
}) {
  const drag = useRef<{ x: number; y: number; frame: Frame; handle: Handle | null } | null>(null);
  const min = { w: Math.min(1, FRAME_MIN / width), h: Math.min(1, FRAME_MIN / height) };
  const place = {
    left: `${frame.x * 100}%`,
    top: `${frame.y * 100}%`,
    width: `${frame.w * 100}%`,
    height: `${frame.h * 100}%`,
  };

  const grip = (handle: Handle | null) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, frame, handle };
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.handle !== handle) return;
      const dx = (e.clientX - d.x) / width;
      const dy = (e.clientY - d.y) / height;
      onChange(d.handle ? resizeFrame(d.frame, d.handle, dx, dy, ratio, min) : moveFrame(d.frame, dx, dy));
    },
    onPointerUp: () => {
      drag.current = null;
    },
    onPointerCancel: () => {
      drag.current = null;
    },
  });

  return (
    <div className="absolute inset-0">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute" style={{ ...place, boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55)' }} />
      </div>
      <div className="absolute" style={place}>
        <div
          role="group"
          tabIndex={0}
          aria-label={label}
          data-autofocus
          className="absolute inset-0 cursor-move touch-none border border-white outline outline-1 outline-black/50 focus-visible:ring-2 focus-visible:ring-accent-c/70"
          onKeyDown={(e) => {
            const arrow = ARROWS[e.key];
            if (!arrow) return;
            e.preventDefault();
            const step = e.shiftKey ? 0.1 : 0.01;
            onChange(moveFrame(frame, arrow[0] * step, arrow[1] * step));
          }}
          {...grip(null)}
        />
        {GRIPS.map(({ handle, cursor, mark, box }) => (
          <div
            key={handle}
            className={`absolute touch-none flex items-center justify-center ${cursor}`}
            style={box}
            {...grip(handle)}
          >
            <span className={`bg-white ring-1 ring-black/50 ${mark}`} />
          </div>
        ))}
      </div>
    </div>
  );
}
