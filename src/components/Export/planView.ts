import type { Filament, Layer } from '../../lib/color/mixing';
import type { HeightMap, QuantizedImage } from '../../lib/image/contract';
import {
  isOffGridIssue,
  seamsFromHeightMap,
  stacksFromHeightMap,
  type ExportIssue,
  type PlanInput,
  type PrintPlan,
} from '../../lib/export/printPlan';
import { layerSteps } from '../../lib/slicer';

type Translate = (key: string) => string;
export type PlanContext = Omit<PlanInput, 'stacks'>;

// {n|layer|layers} picks the word by n
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (m, k: string, one?: string, many?: string) => {
    if (!(k in vars)) return m;
    return String((Number(vars[k]) === 1 ? one : many) ?? vars[k]);
  });
}

export const layersText = (n: number, t: Translate) => fill(t('recipe.layers'), { n });

function fmtMm(mm: number): string {
  return mm.toFixed(2);
}

function approx(v: number): string {
  return v < 10 ? v.toFixed(1) : String(Math.round(v));
}

export function timeText(minutes: number, t: Translate): string {
  const m = minutes < 10 ? Math.max(1, Math.round(minutes)) : Math.round(minutes / 5) * 5;
  if (m < 60) return fill(t('time.minutes'), { m });
  return fill(t(m % 60 === 0 ? 'time.fullHours' : 'time.hours'), { h: Math.floor(m / 60), m: m % 60 });
}

export function imagePlanInput(hm: HeightMap, ctx: PlanContext): PlanInput {
  const cellMm2 = (hm.physicalWidth * hm.physicalHeight) / (hm.width * hm.height);
  return { ...ctx, stacks: stacksFromHeightMap(hm), seams: seamsFromHeightMap(hm), cellMm2 };
}

export function swatchPlanInput(layers: Layer[], ctx: PlanContext, diameter?: number): PlanInput {
  return {
    ...ctx,
    stacks: layers.length > 0 ? [{ layers, cells: 1 }] : [],
    cellMm2: diameter && (Math.PI * diameter ** 2) / 4,
  };
}

export function blockingIssues(plan: PrintPlan): ExportIssue[] {
  return plan.issues.filter((i) => i.severity === 'error');
}

export function issueText(
  issue: ExportIssue,
  plan: PrintPlan,
  filaments: Map<string, Filament>,
  t: Translate,
  cellCounts = false,
): { reason: string; fix: string } {
  const vars = {
    name: issue.filamentId ? (filaments.get(issue.filamentId)?.name ?? issue.filamentId) : '',
    n: issue.count ?? 0,
    cells: cellCounts && issue.count !== undefined ? fill(t('export.cells'), { n: issue.count }) : '',
    step: fmtMm(plan.layerHeight),
    first: fmtMm(plan.firstLayerHeight),
    min: fmtMm(layerSteps(plan.nozzle)[0]),
    nozzle: plan.nozzle,
  };
  const key = isOffGridIssue(issue) ? `${issue.code}.${issue.cause}` : issue.code;
  return {
    reason: fill(t(`export.issue.${key}`), vars),
    fix: fill(t(`export.fix.${key}`), vars),
  };
}

export function blockedText(
  plan: PrintPlan,
  filaments: Map<string, Filament>,
  t: Translate,
): string | null {
  const errors = blockingIssues(plan);
  if (errors.length === 0) return null;
  const { reason } = issueText(errors[0], plan, filaments, t);
  return errors.length === 1
    ? fill(t('export.blocked'), { reason })
    : fill(t('export.blockedMany'), { reason, n: errors.length - 1 });
}

const unbroken = (s: string) => s.replace(/(\d%?) | (?=·)/g, '$1\u00a0');

export function estimateText(plan: PrintPlan, t: Translate): string | null {
  const total = plan.minutes === undefined ? null : fill(t('export.time'), { time: timeText(plan.minutes, t) });
  if (plan.toolChanges <= 0) return total && unbroken(total);
  const vars = { n: plan.toolChanges, g: approx(plan.purgeGrams), time: timeText(plan.purgeMinutes, t) };
  return unbroken(total ? `${total} · ${fill(t('export.swaps'), vars)}` : fill(t('export.swapTime'), vars));
}

export function slicerText(plan: PrintPlan, t: Translate): string {
  const vars = {
    nozzle: plan.nozzle,
    h: fmtMm(plan.layerHeight),
    first: fmtMm(plan.firstLayerHeight),
    infill: plan.sparseInfillPercent,
  };
  return unbroken(fill(t('export.slicer'), vars));
}

export function gridText(
  q: Pick<QuantizedImage, 'width' | 'height' | 'cellMm'>,
  physicalWidth: number,
  physicalHeight: number,
  t: Translate,
): string {
  const px = physicalWidth / q.width;
  const py = physicalHeight / q.height;
  const mm =
    q.cellMm !== undefined
      ? fmtMm(q.cellMm)
      : Math.abs(px - py) < 0.005
        ? fmtMm(px)
        : `${fmtMm(px)} × ${fmtMm(py)}`;
  return fill(t('export.grid'), { w: q.width, h: q.height, mm });
}
