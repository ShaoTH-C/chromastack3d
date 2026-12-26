import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ImageUp, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { touchScreen } from '../../hooks/useDialogFocus';
import { buildCard3mf, cardMm, layoutCard, makeCardSpec, type CardLayout, type CardSpec } from '../../lib/calibration/card';
import { fitCard, type FitResult } from '../../lib/calibration/fit';
import { loadPrintedCards, sameCard, savePrintedCard } from '../../lib/calibration/session';
import type { Quad } from '../../lib/camera/homography';
import { loadPhoto } from '../../lib/camera/loadPhoto';
import { findMarks, snapToMark, type Photo } from '../../lib/camera/marks';
import { readCard, type PhotoProblem, type SkipReason } from '../../lib/camera/readCard';
import { settleMarks } from '../../lib/camera/rings';
import { findPrinter } from '../../lib/export/bambuProject';
import { canSave, downloadBytes } from '../Export/exportActions';
import { fill } from '../Export/planView';
import { toast } from '../Layout/Toast';
import { Dialog } from '../ui/Dialog';
import { PhotoStage, cardView } from './PhotoStage';
import { CardSwatches, PrintStep } from './PrintStep';
import { ResultStep } from './ResultStep';

type Step = 'print' | 'photo' | 'result';
const STEPS: Step[] = ['print', 'photo', 'result'];
const MAX_SKIPPED = 0.3;

export function CalibrationDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const filaments = useAppStore((s) => s.filamentMap);
  const slots = useAppStore((s) => s.amsSlots);
  const baseId = useAppStore((s) => s.baseFilamentId);
  const updateFilament = useAppStore((s) => s.updateFilament);
  const printer = findPrinter(useAppStore((s) => s.printer));
  const material = useAppStore((s) => s.material);
  const titleId = useId();
  const fileRef = useRef<HTMLInputElement>(null);

  const nozzle = useAppStore((s) => s.settings.nozzle);
  const loaded = useMemo(() => makeCardSpec(slots, baseId, filaments, nozzle), [slots, baseId, filaments, nozzle]);
  const [cards, setCards] = useState(() => loadPrintedCards(filaments));
  const [printed, setPrinted] = useState<CardSpec | null>(cards[0] ?? null);
  const [step, setStep] = useState<Step>(printed ? 'photo' : 'print');
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [marks, setMarks] = useState<Quad | null>(null);
  const [found, setFound] = useState(true);
  const [view, setView] = useState({ x: 0, y: 0, w: 1, h: 1 });
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [fit, setFit] = useState<FitResult | null>(null);
  const [picked, setPicked] = useState<ReadonlyMap<number, boolean>>(new Map());

  const layout = useMemo(() => (printed ? layoutCard(printed) : null), [printed]);
  const reading = useMemo(
    () => (photo && marks && layout && step !== 'print' ? readCard(photo, layout, marks) : null),
    [photo, marks, layout, step],
  );
  const used = useMemo(
    () => (reading ? reading.patches.map((p, i) => p.skip !== 'unread' && (picked.get(i) ?? !p.skip)) : []),
    [reading, picked],
  );
  const flagged = reading
    ? reading.patches.flatMap((p, i) => (p.skip !== 'unread' && (p.skip || !used[i]) ? [i] : []))
    : [];
  const skipped = used.filter((u) => !u).length;
  const problem: PhotoProblem | 'manySkipped' | undefined =
    reading?.problem ?? (skipped > MAX_SKIPPED * used.length ? 'manySkipped' : undefined);

  const pick = (patches: number[], keep: boolean) =>
    setPicked((now) => {
      const next = new Map(now);
      for (const i of patches) next.set(i, keep);
      return next;
    });

  const locate = (shot: Photo, card: CardLayout) => {
    const auto = findMarks(shot, card);
    const [w, h] = [shot.width, shot.height];
    setView(cardView(shot, auto));
    setFound(!!auto);
    setMarks(
      auto ?? [
        { x: w * 0.2, y: h * 0.3 },
        { x: w * 0.8, y: h * 0.3 },
        { x: w * 0.8, y: h * 0.7 },
        { x: w * 0.2, y: h * 0.7 },
      ],
    );
  };

  const pickCard = (card: CardSpec) => {
    savePrintedCard(card);
    setCards((list) => [card, ...list.filter((c) => !sameCard(c, card))]);
    if (printed && sameCard(printed, card)) return;
    setPrinted(card);
    setFit(null);
    setPicked(new Map());
    if (photo) locate(photo, layoutCard(card));
  };

  const download = () => {
    if (!loaded || !canSave(t)) return;
    const { bytes } = buildCard3mf(layoutCard(loaded), filaments, printer, material);
    downloadBytes(bytes, 'chromastack3d-calibration-card.3mf', 'model/3mf');
    pickCard(loaded);
  };

  const openPhoto = async (file: File | undefined) => {
    if (!file || !layout) return;
    setBusy(true);
    setLoadError(null);
    setFit(null);
    setPicked(new Map());
    setStep('photo');
    try {
      const next = await loadPhoto(file);
      setPhoto(next);
      locate(next, layout);
    } catch (e) {
      setPhoto(null);
      setMarks(null);
      setLoadError(e instanceof Error && e.message === 'heic' ? 'cal.error.heic' : 'cal.error.decode');
    } finally {
      setBusy(false);
    }
  };

  const dropped = useRef(openPhoto);
  dropped.current = openPhoto;
  useEffect(() => {
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const over = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      // useFileDrop has just set it to none
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      setDragOver(false);
      void dropped.current(e.dataTransfer?.files[0]);
    };
    const paste = (e: ClipboardEvent) => void dropped.current(e.clipboardData?.files[0]);
    window.addEventListener('paste', paste);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('paste', paste);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  const settle = (corner: number) => {
    if (!photo || !marks || !layout) return;
    const [a, b] = layout.finders;
    const perMm = Math.hypot(marks[1].x - marks[0].x, marks[1].y - marks[0].y) / Math.hypot(b.cx - a.cx, b.cy - a.cy);
    const hit = snapToMark(photo, marks[corner], Math.max(24, 2.2 * (a.x1 - a.x0) * perMm));
    const next = marks.slice() as Quad;
    if (hit) next[corner] = hit;
    setMarks(settleMarks(photo, layout, next) ?? next);
  };

  const observed = useMemo(() => {
    let k = 0;
    return used.map((u) => (u ? k++ : -1));
  }, [used]);

  const run = () => {
    if (!reading || !layout) return;
    const observations = layout.patches
      .map((p, i) => ({ stack: p.stack, ratio: reading.patches[i].ratio, clipped: reading.patches[i].clipped }))
      .filter((_, i) => used[i]);
    const { spec } = layout;
    setFit(
      fitCard({ baseId: spec.baseId, filaments, observations, p3: photo?.p3, around: reading.around, ...cardMm(spec.nozzle) }),
    );
    setStep('result');
  };

  const apply = (ids: string[]) => {
    if (!fit) return;
    const now = Date.now();
    const changed = fit.spools.filter((s) => ids.includes(s.id) && filaments.has(s.id));
    const before = changed.map((s) => {
      const f = filaments.get(s.id);
      return { id: s.id, km: f?.km, calibratedAt: f?.calibratedAt };
    });
    for (const s of changed) updateFilament(s.id, { km: s.km, calibratedAt: now });
    toast(fill(t('cal.applied'), { n: changed.length }), {
      variant: 'success',
      action: {
        label: t('cal.undo'),
        run: () => {
          for (const b of before) updateFilament(b.id, { km: b.km, calibratedAt: b.calibratedAt });
        },
      },
    });
    onClose();
  };

  const reasons = (['glare', 'shadow', 'uneven', 'unread', undefined] satisfies (SkipReason | undefined)[]).flatMap((r) => {
    const n = used.filter((u, i) => !u && reading?.patches[i].skip === r).length;
    return n > 0 ? [`${t(`cal.skip.${r ?? 'manual'}`)} ${n}`] : [];
  });
  const kept = flagged.filter((i) => used[i]).length;
  const patchLabel = (row: number, col: number, skip?: SkipReason) =>
    fill(t('cal.patchAt'), { row: row + 1, col: col + 1 }) + (skip ? ` · ${t(`cal.skip.${skip}`)}` : '');
  const unplaced = !found && problem === 'offMarks';

  return (
    <Dialog labelledBy={titleId} keepOpen={!!photo} onClose={onClose} className="w-full max-w-[640px]">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h3 id={titleId} className="h-section">
          {t('cal.title')}
        </h3>
        <button
          type="button"
          className="h-8 w-8 shrink-0 rounded-lg hover:bg-white/10 flex items-center justify-center text-ink-300 hover:text-white transition"
          onClick={onClose}
          aria-label={t('common.close')}
          title={t('common.close')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <ol className="flex items-center gap-2 mb-5 text-xs">
        {STEPS.map((s, i) => {
          const at = STEPS.indexOf(step);
          return (
            <li key={s} className="flex items-center gap-2 min-w-0" aria-current={s === step ? 'step' : undefined}>
              {i > 0 && <span className="h-px w-4 sm:w-8 bg-white/15 shrink-0" />}
              <span
                className={`num h-5 w-5 shrink-0 rounded-full flex items-center justify-center text-[11px] font-semibold ${
                  i <= at ? 'bg-accent-c text-ink-950' : 'bg-white/10 text-ink-300'
                }`}
              >
                {i < at ? <Check className="h-3 w-3" /> : i + 1}
              </span>
              <span className={s === step ? 'font-semibold' : 'text-ink-300'}>{t(`cal.step.${s}`)}</span>
            </li>
          );
        })}
      </ol>

      {step === 'print' && (
        <PrintStep
          loaded={loaded}
          cards={cards}
          onPrinted={(card) => {
            pickCard(card);
            setStep('photo');
          }}
          onDownload={download}
        />
      )}

      {step === 'photo' && printed && layout && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="label">{t('cal.printed')}</span>
            <CardSwatches card={printed} filaments={filaments} />
            <button
              type="button"
              className="ml-auto text-xs text-ink-300 hover:text-white underline underline-offset-2"
              onClick={() => setStep('print')}
            >
              {t('cal.reprint')}
            </button>
          </div>

          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-label={t('cal.pick')}
            onChange={(e) => {
              void openPhoto(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {!photo && (
            <button
              type="button"
              className={`w-full rounded-xl border border-dashed px-4 py-10 flex flex-col items-center gap-2 text-center transition ${
                dragOver ? 'border-accent-c bg-accent-c/10' : 'border-white/20 hover:border-white/40 bg-white/5'
              }`}
              onClick={() => fileRef.current?.click()}
            >
              <ImageUp className="h-6 w-6 text-ink-300" />
              <span className="text-sm">{t(busy ? 'cal.reading' : touchScreen() ? 'cal.pick' : 'cal.drop')}</span>
              <span className="text-[11px] text-ink-400">{t('cal.dropFormats')}</span>
            </button>
          )}
          {loadError && (
            <p role="alert" className="flex items-start gap-2 rounded-lg bg-rose-500/10 ring-1 ring-rose-400/30 px-3 py-2 text-xs text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              {t(loadError)}
            </p>
          )}
          {!photo && <p className="text-xs text-ink-300">{t('cal.tips')}</p>}

          {photo && marks && (
            <>
              <PhotoStage
                photo={photo}
                view={view}
                marks={marks}
                reading={reading}
                used={used}
                patchLabels={layout.patches.map((p, i) => patchLabel(p.row, p.col, reading?.patches[i].skip))}
                cornerLabels={['tl', 'tr', 'br', 'bl'].map((c) => t(`cal.corner.${c}`))}
                highlight={dragOver}
                onMove={setMarks}
                onDrop={settle}
                onToggle={(i) => pick([i], !used[i])}
              />
              {busy ? (
                <p role="status" className="text-xs text-ink-300">
                  {t('cal.reading')}
                </p>
              ) : problem && !unplaced ? (
                <p role="alert" className="flex items-start gap-2 rounded-lg bg-rose-500/10 ring-1 ring-rose-400/30 px-3 py-2 text-xs text-rose-300">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  {t(`cal.problem.${problem}`)}
                </p>
              ) : (
                (unplaced || reading?.blurry) && (
                  <p className="text-xs text-amber-300">{t(unplaced ? 'cal.marksMissing' : 'cal.warn.blurry')}</p>
                )
              )}
              {skipped + flagged.length > 0 && !reading?.problem && (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-ink-300">
                  <span>
                    {fill(t('cal.skipped'), { n: skipped })}
                    <span className="text-ink-400">{reasons.map((r) => ` · ${r}`).join('')}</span>
                  </span>
                  {flagged.length > 0 && (
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        className="accent-accent-c"
                        checked={kept === flagged.length}
                        ref={(el) => {
                          if (el) el.indeterminate = kept > 0 && kept < flagged.length;
                        }}
                        onChange={(e) => pick(flagged, e.target.checked)}
                      />
                      {t('cal.keepAll')}
                    </label>
                  )}
                </div>
              )}
            </>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            {photo && (
              <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
                <ImageUp className="h-4 w-4" />
                {t('cal.choose')}
              </button>
            )}
            <button type="button" className="btn-primary" disabled={busy || !reading || !!problem} onClick={run}>
              {t('cal.run')}
            </button>
          </div>
        </div>
      )}

      {step === 'result' && fit && layout && (
        <ResultStep
          fit={fit}
          layout={layout}
          filaments={filaments}
          observed={observed}
          onBack={() => setStep('photo')}
          onApply={apply}
        />
      )}
    </Dialog>
  );
}
