import { AlertTriangle, Ban, ChevronRight, XCircle } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { besideTower, findPrinter, plateLayout, primeTower } from '../../lib/export/bambuProject';
import type { PrintPlan } from '../../lib/export/printPlan';
import { blockingIssues, estimateText, fill, issueText, slicerText } from './planView';

interface Props {
  plan: PrintPlan;
  size?: [number, number];
  detail?: string;
  cellCounts?: boolean;
}

export function ExportPlanSummary({ plan, size, detail, cellCounts = false }: Props) {
  const t = useT();
  const estimate = estimateText(plan, t);
  const printer = findPrinter(useAppStore((s) => s.printer));
  return (
    <div className="space-y-3">
      <SpoolList plan={plan} />
      {estimate && (
        <div className="text-xs leading-relaxed break-keep text-pretty text-ink-300 tabular-nums">
          {estimate}
        </div>
      )}
      <ExportIssues plan={plan} cellCounts={cellCounts} />
      {size && <TowerNote plan={plan} size={size} />}
      <details className="group text-xs text-ink-400">
        <summary className="inline-flex items-center gap-1 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
          <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
          {t('export.details')}
        </summary>
        <div className="mt-2 pl-[18px] space-y-1 leading-relaxed">
          {detail && <div className="tabular-nums">{detail}</div>}
          <div>{slicerText(plan, t)}</div>
          {printer && <div>{t('export.plate')}</div>}
          <div>{t(printer ? 'export.openHint' : 'export.openHint.other')}</div>
        </div>
      </details>
    </div>
  );
}

function TowerNote({ plan, size: [width, depth] }: { plan: PrintPlan; size: [number, number] }) {
  const t = useT();
  const printer = findPrinter(useAppStore((s) => s.printer));
  const slots = useAppStore((s) => s.amsSlots);
  const filamentMap = useAppStore((s) => s.filamentMap);
  const tower =
    printer &&
    primeTower(printer, slots.map((id) => (id && filamentMap.get(id)) || null), {
      filaments: plan.extruders.length,
      layerHeight: plan.layerHeight,
      height: plan.maxHeight,
    });
  if (!printer || !tower) return null;
  if (plateLayout(printer, { x0: 0, x1: width, y0: 0, y1: depth }, tower).tower) return null;
  const n = Math.floor(Math.min(...besideTower(printer, tower)));
  return <Note reason={t('export.noTower')} fix={fill(t('export.noTower.fix'), { n })} />;
}

function SpoolList({ plan }: { plan: PrintPlan }) {
  const t = useT();
  const filamentMap = useAppStore((s) => s.filamentMap);
  if (plan.extruders.length === 0) return null;
  return (
    <ul className="rounded-lg border border-white/5 divide-y divide-white/5">
      {plan.extruders.map((e) => {
        const f = filamentMap.get(e.filamentId);
        return (
          <li key={e.extruder} className="flex items-center gap-2.5 px-2.5 py-1.5 text-xs">
            <span
              className="h-4 w-4 rounded ring-1 ring-white/20 shrink-0"
              style={{ background: f?.hex ?? '#888888' }}
            />
            <span className="text-ink-100 truncate min-w-0 flex-1">{f?.name ?? e.filamentId}</span>
            {e.inAms ? (
              <span className="num text-ink-400 shrink-0">AMS {e.extruder}</span>
            ) : (
              <span className="text-rose-400 shrink-0">{t('export.notInAms')}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ExportIssues({ plan, cellCounts }: { plan: PrintPlan; cellCounts: boolean }) {
  const t = useT();
  const filamentMap = useAppStore((s) => s.filamentMap);
  if (plan.issues.length === 0) return null;
  const sorted = [...plan.issues].sort(
    (a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'),
  );
  return (
    <ul className="space-y-1.5">
      {sorted.map((issue, i) => {
        const { reason, fix } = issueText(issue, plan, filamentMap, t, cellCounts);
        return (
          <li key={`${issue.code}-${i}`}>
            <Note reason={reason} fix={fix} error={issue.severity === 'error'} />
          </li>
        );
      })}
    </ul>
  );
}

function Note({ reason, fix, error = false }: { reason: string; fix: string; error?: boolean }) {
  const Icon = error ? XCircle : AlertTriangle;
  return (
    <div
      className={`flex gap-2 rounded-lg border px-2.5 py-2 ${
        error ? 'border-rose-400/40 bg-rose-500/10' : 'border-amber-400/40 bg-amber-500/10'
      }`}
    >
      <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${error ? 'text-rose-400' : 'text-amber-300'}`} />
      <div className="min-w-0 text-xs leading-snug">
        <div className="text-ink-100">{reason}</div>
        <div className="text-ink-300 mt-0.5">{fix}</div>
      </div>
    </div>
  );
}

export function ExportBlockedNote({ plan }: { plan: PrintPlan }) {
  const t = useT();
  if (blockingIssues(plan).length === 0) return null;
  return (
    <div className="flex items-start gap-1.5 text-xs text-ink-200">
      <Ban className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-400" />
      <span>{t('export.blockedNote')}</span>
    </div>
  );
}
