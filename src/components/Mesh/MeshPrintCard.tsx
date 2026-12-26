import { AlertTriangle, Ban, Clock, Download, Loader2, Printer } from 'lucide-react';
import { buildMeshRequest } from '../../hooks/useMeshSolver';
import { useT } from '../../i18n';
import { findPrinter, fitsPlate } from '../../lib/export/bambuProject';
import { exportInWorker } from '../../lib/export/exportClient';
import { inMaterial } from '../../lib/export/printPlan';
import { MIN_HEIGHT_MM } from '../../lib/mesh/loadModel';
import { layerSteps } from '../../lib/slicer';
import { useAppStore } from '../../store/useAppStore';
import { ExportPlanSummary } from '../Export/ExportPlanSummary';
import { PrinterSelect } from '../Export/PrinterSelect';
import { THREE_MF_TYPE, downloadBytes, useExportRunner } from '../Export/exportActions';
import { fill } from '../Export/planView';
import { modelStem } from './meshActions';
import { Choice } from '../ui/controls';
import { previewThumbnail } from './previewShot';

const LONG_SWAP_MINUTES = 120;

export function MeshPrintCard() {
  const t = useT();
  const mesh = useAppStore((s) => s.mesh);
  const plan = useAppStore((s) => s.meshPlan);
  const solving = useAppStore((s) => s.meshSolving);
  const layerMm = useAppStore((s) => s.meshLayerMm);
  const setLayerMm = useAppStore((s) => s.setMeshLayerMm);
  const nozzle = useAppStore((s) => s.settings.nozzle);
  const heightMm = useAppStore((s) => s.meshHeightMm);
  const printer = findPrinter(useAppStore((s) => s.printer));
  const material = useAppStore((s) => s.material);
  const runner = useExportRunner();
  const busy = runner.busy !== null;
  const hasAms = useAppStore((s) => s.amsSlots.some(Boolean));
  const failed = useAppStore((s) => s.meshFailed);
  const print = plan && inMaterial(plan.print, material);
  const missing = !hasAms ? t('mesh.error.noFilament') : failed ? t('solver.meshFailed') : null;

  const scale = mesh ? heightMm / mesh.size[2] : 1;
  const [w, d] = mesh ? [mesh.size[0] * scale, mesh.size[1] * scale] : [0, 0];
  const tooBig =
    mesh && printer && (heightMm > printer.height || !fitsPlate(printer, w, d))
      ? fill(t('mesh.tooBig'), { w: w.toFixed(0), d: d.toFixed(0), h: heightMm.toFixed(0), printer: printer.id })
      : null;

  const export3mf = () =>
    runner.run('3mf', async (onProgress) => {
      const request = buildMeshRequest(useAppStore.getState());
      if (!mesh || !request) return;
      onProgress(0);
      const stem = modelStem(mesh.source.name, t);
      const thumbnailPng = await previewThumbnail().catch(() => undefined);
      const bytes = await exportInWorker(
        { kind: 'mesh3mf', request, opts: { title: stem, printer, material, thumbnailPng } },
        { onProgress },
      );
      downloadBytes(bytes, `chromastack3d_${stem}_${Math.round(heightMm)}mm.3mf`, THREE_MF_TYPE);
    });

  return (
    <div className="card space-y-4">
      <div className="flex items-center gap-2.5">
        <Printer className="h-4 w-4 text-accent-c" />
        <h2 className="h-section">{t('print.title')}</h2>
      </div>
      <PrinterSelect />
      <Choice
        label={t('settings.layerStep')}
        value={layerMm}
        options={layerSteps(nozzle).map((v) => ({ value: v, text: v.toFixed(2) }))}
        onChange={setLayerMm}
      />
      {tooBig && <p className="text-xs text-rose-400">{tooBig}</p>}
      {plan && print && (
        <div className={`space-y-3 transition-opacity ${solving ? 'opacity-50' : ''}`}>
          {!plan.watertight && (
            <p className="flex gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-2 text-xs text-ink-100">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
              {t('mesh.open')}
            </p>
          )}
          {print.purgeMinutes > LONG_SWAP_MINUTES && <LongPrintNote />}
          <ExportPlanSummary plan={print} size={[w, d]} />
        </div>
      )}
      <button
        type="button"
        className="btn-primary w-full whitespace-nowrap"
        disabled={!plan || solving || busy || !!tooBig}
        onClick={export3mf}
        title={tooBig ?? missing ?? undefined}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
        {busy ? `${t('export.working')} ${Math.round((runner.progress ?? 0) * 100)}%` : t('export.threeMf')}
      </button>
      {!plan && missing && (
        <div className="flex items-start gap-1.5 text-xs text-ink-200">
          <Ban className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-400" />
          <span>{missing}</span>
        </div>
      )}
    </div>
  );
}

function LongPrintNote() {
  const t = useT();
  const heightMm = useAppStore((s) => s.meshHeightMm);
  const setHeightMm = useAppStore((s) => s.setMeshHeightMm);
  const colors = useAppStore((s) => s.meshPlan?.bins.length ?? 1);
  const setColors = useAppStore((s) => s.setMeshColors);
  const smaller = 'btn !py-1 !px-2.5 !text-xs';
  return (
    <div className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-2 text-xs space-y-2">
      <p className="flex gap-2 text-ink-100">
        <Clock className="h-4 w-4 shrink-0 text-amber-300" />
        {t('mesh.long')}
      </p>
      <div className="flex flex-wrap gap-2 pl-6">
        {colors > 1 && (
          <button type="button" className={smaller} onClick={() => setColors(colors - 1)}>
            {t('mesh.long.fewer')}
          </button>
        )}
        {heightMm > MIN_HEIGHT_MM && (
          <button type="button" className={smaller} onClick={() => setHeightMm(heightMm * 0.8)}>
            {t('mesh.long.smaller')}
          </button>
        )}
      </div>
    </div>
  );
}

export default MeshPrintCard;
