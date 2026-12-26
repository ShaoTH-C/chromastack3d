import { useMemo } from 'react';
import { Download, Loader2, Printer } from 'lucide-react';
import { readySwatchLayers, useAppStore } from '../../store/useAppStore';
import { SWATCH_DIAMETER_MAX, SWATCH_DIAMETER_MIN } from '../../store/defaults';
import { useT } from '../../i18n';
import { shownLayers, useSwatchSettings } from '../../hooks/useSolver';
import { findPrinter } from '../../lib/export/bambuProject';
import { planPrint } from '../../lib/export/printPlan';
import { ExportBlockedNote, ExportPlanSummary } from '../Export/ExportPlanSummary';
import { ExportPdfButton } from '../Export/ExportPdfButton';
import { PrinterSelect } from '../Export/PrinterSelect';
import { MmInput } from '../Export/PrintSizeControls';
import { THREE_MF_TYPE, downloadBytes, useExportRunner } from '../Export/exportActions';
import { blockedText, swatchPlanInput } from '../Export/planView';
import { Choice } from '../ui/controls';

export function SwatchPrintCard() {
  const t = useT();
  const layers = useAppStore(shownLayers);
  const filamentMap = useAppStore((s) => s.filamentMap);
  const amsSlots = useAppStore((s) => s.amsSlots);
  const baseFilamentId = useAppStore((s) => s.baseFilamentId);
  const settings = useAppStore((s) => s.settings);
  const setSettings = useAppStore((s) => s.setSettings);
  const targetHex = useAppStore((s) => s.targetHex);
  const printer = findPrinter(useAppStore((s) => s.printer));
  const material = useAppStore((s) => s.material);
  const diameter = useAppStore((s) => s.swatchDiameter);
  const setDiameter = useAppStore((s) => s.setSwatchDiameter);
  const shown = useSwatchSettings();
  const runner = useExportRunner();

  const plan = useMemo(
    () =>
      planPrint(swatchPlanInput(layers, { amsSlots, baseFilamentId, filaments: filamentMap, settings, material }, diameter)),
    [layers, amsSlots, baseFilamentId, filamentMap, settings, material, diameter],
  );
  const blocked = blockedText(plan, filamentMap, t);
  const ready = useAppStore((s) => !!readySwatchLayers(s)?.length);

  const export3mf = () =>
    runner.run('3mf', async () => {
      const { buildThreeMf } = await import('../../lib/export/threeMf');
      const bytes = buildThreeMf({
        layers,
        filaments: filamentMap,
        amsSlots,
        baseFilamentId,
        diameter,
        name: `ChromaStack3D ${targetHex}`,
        printFlipped: settings.printFlipped,
        addWhiteTop: settings.addWhiteTop,
        whiteTopThickness: settings.whiteTopThickness,
        plan,
        printer,
        material,
      });
      const name = `chromastack3d_${targetHex.slice(1)}_${Math.round(diameter)}mm.3mf`;
      downloadBytes(bytes, name, THREE_MF_TYPE);
    });

  return (
    <div className="card space-y-4">
      <div className="flex items-center gap-2.5">
        <Printer className="h-4 w-4 text-accent-c" />
        <h2 className="h-section">{t('print.title')}</h2>
      </div>
      <Choice
        label={t('settings.viewing.label')}
        hideLabel
        value={settings.viewingMode ?? 'reflective'}
        options={[
          { value: 'reflective', text: t('settings.viewing.reflective') },
          { value: 'transmissive', text: t('settings.viewing.transmissive') },
        ]}
        onChange={(viewingMode) => setSettings({ viewingMode })}
      />
      <label className="flex items-center gap-2 text-xs text-ink-300">
        <span className="mr-auto">{t('recipe.diameter')}</span>
        <MmInput value={diameter} min={SWATCH_DIAMETER_MIN} max={SWATCH_DIAMETER_MAX} onCommit={setDiameter} />
        mm
      </label>
      <PrinterSelect />
      {layers.length > 0 && <ExportPlanSummary plan={plan} />}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn-primary flex-1 whitespace-nowrap"
          onClick={export3mf}
          disabled={!ready || runner.busy !== null || !!blocked}
          title={blocked ?? undefined}
        >
          {runner.busy === '3mf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {t(runner.busy === '3mf' ? 'export.working' : 'export.threeMf')}
        </button>
        <ExportPdfButton
          sheet={(lib) =>
            lib.swatchSheet({ plan, filaments: filamentMap, settings: shown, baseFilamentId, t }, layers, targetHex, diameter)
          }
          name={`chromastack3d_${targetHex.slice(1)}.pdf`}
          runner={runner}
          disabled={!ready}
        />
      </div>
      {ready && <ExportBlockedNote plan={plan} />}
    </div>
  );
}
