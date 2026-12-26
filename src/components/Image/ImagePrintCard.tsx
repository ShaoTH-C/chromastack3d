import { useMemo } from 'react';
import { Ban, Download, FileBox, Loader2, Printer } from 'lucide-react';
import { RELIEF_MAX_MM } from '../../store/defaults';
import { useAppStore, type AppState } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { exportInWorker } from '../../lib/export/exportClient';
import { buildHeightMap, hasShape } from '../../lib/export/heightmap';
import { findPrinter, fitsPlate } from '../../lib/export/bambuProject';
import { planPrint } from '../../lib/export/printPlan';
import { colorRows } from '../../lib/image/colorSwaps';
import { gridIsFor, stillWorking } from '../../lib/image/pending';
import { IMAGE_STYLES, imageStyle } from '../../lib/image/style';
import { ExportBlockedNote, ExportPlanSummary } from '../Export/ExportPlanSummary';
import { ExportPdfButton } from '../Export/ExportPdfButton';
import { PrinterSelect } from '../Export/PrinterSelect';
import { PrintSizeControls } from '../Export/PrintSizeControls';
import { THREE_MF_TYPE, downloadBytes, thumbnailOrWarn, useExportRunner } from '../Export/exportActions';
import { blockedText, blockingIssues, fill, gridText, imagePlanInput } from '../Export/planView';
import { Choice, Slider } from '../ui/controls';

type JobInput = Pick<
  AppState,
  | 'batch'
  | 'quantized'
  | 'physicalWidth'
  | 'physicalHeight'
  | 'amsSlots'
  | 'baseFilamentId'
  | 'filamentMap'
  | 'settings'
  | 'material'
>;

const WAIT_MS = 20_000;

function printJob(s: JobInput) {
  const { batch, quantized } = s;
  if (!batch || !quantized) return null;
  const recipes = new Map(batch.recipes.map((r) => [r.binId, r]));
  const heightMap = buildHeightMap(quantized, recipes, s.physicalWidth, s.physicalHeight);
  const plan = planPrint(
    imagePlanInput(heightMap, {
      amsSlots: s.amsSlots,
      baseFilamentId: s.baseFilamentId,
      filaments: s.filamentMap,
      settings: s.settings,
      material: s.material,
    }),
  );
  const stem = `chromastack3d_${colorRows(quantized.bins).length}colors_${s.physicalWidth}x${s.physicalHeight}mm`;
  return { batch, quantized, recipes, heightMap, plan, stem, shaped: hasShape(heightMap) };
}

function settled(): Promise<AppState> {
  const now = useAppStore.getState();
  if (!stillWorking(now)) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      stop();
      clearTimeout(timer);
      resolve(useAppStore.getState());
    };
    const stop = useAppStore.subscribe((s) => {
      if (!stillWorking(s)) done();
    });
    const timer = setTimeout(done, WAIT_MS);
  });
}

async function settledJob() {
  const s = await settled();
  if (s.mode !== 'image' || stillWorking(s) || !s.quantized) return null;
  if (!gridIsFor(s.quantized, s.physicalWidth, s.physicalHeight)) return null;
  const job = printJob(s);
  return job && { ...job, s };
}

export function ImagePrintCard() {
  const t = useT();
  const batch = useAppStore((s) => s.batch);
  const quantized = useAppStore((s) => s.quantized);
  const filamentMap = useAppStore((s) => s.filamentMap);
  const width = useAppStore((s) => s.physicalWidth);
  const height = useAppStore((s) => s.physicalHeight);
  const baseFilamentId = useAppStore((s) => s.baseFilamentId);
  const hasBase = useAppStore((s) => s.baseThickness > 0 && !!s.baseFilamentId && s.filamentMap.has(s.baseFilamentId));
  const amsSlots = useAppStore((s) => s.amsSlots);
  const settings = useAppStore((s) => s.settings);
  const setSettings = useAppStore((s) => s.setSettings);
  const material = useAppStore((s) => s.material);
  const working = useAppStore(stillWorking);
  const failed = useAppStore((s) => s.batchFailed);
  const printer = findPrinter(useAppStore((s) => s.printer));
  const runner = useExportRunner();
  const style = imageStyle(settings);

  const job = useMemo(
    () =>
      printJob({
        batch,
        quantized,
        physicalWidth: width,
        physicalHeight: height,
        amsSlots,
        baseFilamentId,
        filamentMap,
        settings,
        material,
      }),
    [batch, quantized, width, height, amsSlots, baseFilamentId, filamentMap, settings, material],
  );

  const tooBig =
    printer && !fitsPlate(printer, width, height)
      ? fill(t('print.tooBig'), { w: width, h: height, printer: printer.id })
      : null;
  const blocked = tooBig ?? (job && blockedText(job.plan, filamentMap, t));
  const missing = job
    ? null
    : !amsSlots.some(Boolean)
      ? t('mesh.error.noFilament')
      : failed
        ? t('imagePrint.failed')
        : null;
  const idle = runner.busy === null;

  const exportStl = () =>
    runner.run('stl', async () => {
      const now = await settledJob();
      if (!now) return;
      const opts = { viewFrom: now.s.settings.printFlipped ? ('bottom' as const) : ('top' as const) };
      const bytes = await exportInWorker({ kind: 'imageStl', heightMap: now.heightMap, opts });
      downloadBytes(bytes, `${now.stem}.stl`, 'application/sla');
    });

  const export3mf = () =>
    runner.run('3mf', async () => {
      const now = await settledJob();
      if (!now) return;
      const { s, heightMap, plan } = now;
      const onPlate = findPrinter(s.printer);
      if (blockingIssues(plan).length > 0) return;
      if (onPlate && !fitsPlate(onPlate, s.physicalWidth, s.physicalHeight)) return;
      const bytes = await exportInWorker({
        kind: 'image3mf',
        opts: {
          heightMap,
          filaments: s.filamentMap,
          amsSlots: s.amsSlots,
          baseFilamentId: s.baseFilamentId,
          name: 'ChromaStack3D image',
          thumbnailPng: await thumbnailOrWarn(heightMap, now.recipes, 512, t),
          printFlipped: s.settings.printFlipped,
          addWhiteTop: s.settings.addWhiteTop,
          whiteTopThickness: s.settings.whiteTopThickness,
          plan,
          printer: onPlate,
          material: s.material,
        },
      });
      downloadBytes(bytes, `${now.stem}.3mf`, THREE_MF_TYPE);
    });

  return (
    <div className="card space-y-4">
      <div className="flex items-center gap-2.5">
        <Printer className="h-4 w-4 text-accent-c" />
        <h2 className="h-section">{t('print.title')}</h2>
      </div>
      <Choice
        label={t('print.style')}
        hideLabel
        value={style}
        options={[
          { value: 'flat', text: t('print.style.flat') },
          { value: 'relief', text: t('print.style.relief') },
          { value: 'backlit', text: t('print.style.backlit') },
        ]}
        help={style === 'relief' && !hasBase ? t('imageStyle.relief.noBase') : undefined}
        onChange={(v) => setSettings(IMAGE_STYLES[v])}
      />
      {style !== 'flat' && hasBase && (
        <Slider
          label={t(`print.depth.${style}`)}
          value={settings.reliefMm ?? 0}
          text={`${(settings.reliefMm ?? 0).toFixed(2)} mm`}
          min={style === 'backlit' ? 0 : settings.layerStep}
          max={RELIEF_MAX_MM}
          step={settings.layerStep}
          onChange={(reliefMm) => setSettings({ reliefMm })}
        />
      )}
      <PrintSizeControls />
      <PrinterSelect />
      {tooBig && <p className="text-xs text-rose-400">{tooBig}</p>}
      {job && (
        <div className={`transition-opacity ${working ? 'opacity-50' : ''}`}>
          <ExportPlanSummary
            plan={job.plan}
            size={[width, height]}
            detail={gridText(job.quantized, width, height, t)}
            cellCounts
          />
        </div>
      )}
      <div className="space-y-2">
        <button
          type="button"
          className="btn-primary w-full whitespace-nowrap"
          disabled={!job || !idle || !!blocked}
          onClick={export3mf}
          title={blocked ?? missing ?? (job ? undefined : t('imagePrint.busy'))}
        >
          {runner.busy === '3mf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {t(runner.busy === '3mf' ? 'export.working' : 'export.threeMf')}
        </button>
        <div className="flex gap-2">
          {job?.shaped && (
            <button
              type="button"
              className="btn flex-1 whitespace-nowrap"
              disabled={!idle}
              onClick={exportStl}
              title={t('export.stlTip')}
            >
              {runner.busy === 'stl' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileBox className="h-4 w-4" />}
              {t(runner.busy === 'stl' ? 'export.working' : 'export.stl')}
            </button>
          )}
          {job && (
            <ExportPdfButton
              sheet={async (lib) => {
                const now = await settledJob();
                if (!now) return null;
                const { plan, quantized, batch, heightMap, s } = now;
                const { filamentMap: filaments, settings, baseFilamentId } = s;
                return lib.imageSheet({ plan, filaments, settings, baseFilamentId, t }, quantized, batch, heightMap);
              }}
              name={`${job.stem}.pdf`}
              runner={runner}
              className="btn flex-1 whitespace-nowrap"
            />
          )}
        </div>
      </div>
      {job && <ExportBlockedNote plan={job.plan} />}
      {missing && (
        <div className="flex items-start gap-1.5 text-xs text-ink-200">
          <Ban className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-400" />
          <span>{missing}</span>
        </div>
      )}
    </div>
  );
}

export default ImagePrintCard;
