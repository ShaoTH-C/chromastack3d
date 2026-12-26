import { describe, expect, it } from 'vitest';
import {
  blockedText,
  blockingIssues,
  estimateText,
  fill,
  gridText,
  imagePlanInput,
  issueText,
  slicerText,
  swatchPlanInput,
  type PlanContext,
} from '../planView';
import {
  planPrint,
  type ExportIssue,
  type ExportIssueCode,
  type PrintPlan,
} from '../../../lib/export/printPlan';
import { buildMultiRegion3Mf } from '../../../lib/export/threeMfMulti';
import { makeHeightMap, read3mf } from '../../../lib/export/__tests__/meshProbe';
import type { Filament, Layer, PrintSettings } from '../../../lib/color/mixing';
import {
  DEFAULT_AMS_PRESET,
  DEFAULT_FILAMENTS,
  LEGACY_AMS_PRESET,
} from '../../../lib/filaments/defaults';
import { translate } from '../../../i18n';

const zh = (k: string) => translate('zh', k);
const en = (k: string) => translate('en', k);
const filaments = new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const settings: PrintSettings = {
  base: { r: 1, g: 1, b: 1 },
  layerStep: 0.08,
  model: 'kubelkaMunk',
};

const plan = (patch: Partial<PrintPlan> = {}): PrintPlan => ({
  extruders: [],
  extruderOf: {},
  capFilamentId: null,
  issues: [],
  nozzle: 0.4,
  layerHeight: 0.08,
  firstLayerHeight: 0.2,
  sparseInfillPercent: 100,
  toolChanges: 0,
  purgeGrams: 0,
  purgeMinutes: 0,
  maxHeight: 0,
  ...patch,
});

const stack = (...ids: string[]): Layer[] => [
  { filamentId: 'bambu-white', thickness: 0.6 },
  ...ids.map((filamentId) => ({ filamentId, thickness: 0.16 })),
];

describe('plan inputs', () => {
  const ctx: PlanContext = {
    amsSlots: DEFAULT_AMS_PRESET.slice(),
    baseFilamentId: 'bambu-white',
    filaments,
    settings,
  };
  const sandwich: Layer[] = [
    { filamentId: 'bambu-white', thickness: 0.6 },
    { filamentId: 'bambu-magenta', thickness: 0.16 },
    { filamentId: 'bambu-white', thickness: 1.2 },
    { filamentId: 'bambu-cyan', thickness: 0.08 },
  ];
  // bin 1 loses a cell to the mask, bin 2 has no recipe
  const hm = makeHeightMap(3, 2, [0, 1, 2, 0, 1, 0], [sandwich, stack('bambu-yellow')], 10, [1, 1, 1, 1, 0, 1]);

  it('reads the image stacks off the height map the exporter gets', () => {
    const input = imagePlanInput(hm, ctx);
    expect(input.stacks).toEqual([
      { layers: sandwich, cells: 3 },
      { layers: stack('bambu-yellow'), cells: 1 },
      { layers: [], cells: 1 },
    ]);
    expect(input.filaments).toBe(filaments);
  });

  it('lists a filament once, with every role it plays', () => {
    const p = planPrint(imagePlanInput(hm, ctx));
    expect(p.extruders.map((e) => [e.extruder, e.filamentId, e.roles])).toEqual([
      [1, 'bambu-white', ['base', 'color']],
      [2, 'bambu-cyan', ['color']],
      [3, 'bambu-magenta', ['color']],
      [4, 'bambu-yellow', ['color']],
    ]);
    expect(p.issues).toEqual([{ code: 'emptyColumns', severity: 'warn', count: 1 }]);
  });

  it('puts every 3MF part on the extruder the panel lists', () => {
    const p = planPrint(imagePlanInput(hm, { ...ctx, settings: { ...settings, addWhiteTop: true } }));
    expect(p.extruders[0].roles).toEqual(['base', 'color', 'cap']);
    const { parts } = read3mf(
      buildMultiRegion3Mf({
        heightMap: hm,
        filaments,
        amsSlots: ctx.amsSlots,
        baseFilamentId: 'bambu-white',
        addWhiteTop: true,
        plan: p,
      }),
    );
    expect(parts.map((part) => [part.label, part.extruder])).toEqual([
      ['PLA Basic Jade White', 1],
      ['PLA Basic Jade White (WhiteTop)', 1],
      ['PLA Basic Cyan', 2],
      ['PLA Basic Magenta', 3],
      ['PLA Basic Yellow', 4],
    ]);
  });

  it('makes the swatch a single one-cell stack', () => {
    const layers = stack('bambu-cyan');
    expect(swatchPlanInput(layers, ctx).stacks).toEqual([{ layers, cells: 1 }]);
    expect(swatchPlanInput([], ctx).stacks).toEqual([]);
  });

  it('flags the fifth spool when C/M/Y/K sits in the AMS and the base is white', () => {
    const p = planPrint(
      swatchPlanInput(stack('bambu-cyan', 'bambu-magenta'), {
        amsSlots: LEGACY_AMS_PRESET.slice(),
        baseFilamentId: 'bambu-white',
        filaments,
        settings,
      }),
    );
    const white = p.extruders.find((e) => e.filamentId === 'bambu-white');
    expect(white).toMatchObject({ extruder: 5, inAms: false });
    expect(blockingIssues(p).map((i) => i.code)).toEqual(['filamentNotInAms']);
    expect(blockedText(p, filaments, zh)).toBe(
      '暂时不能导出 3MF：PLA Basic Jade White 不在 AMS 里，打印时会用成 1 号槽的料',
    );
  });
});

describe('issue wording', () => {
  const codes = Object.keys({
    filamentNotInAms: 0,
    whiteCapNoWhite: 0,
    emptyColumns: 0,
    offLayerGrid: 0,
    capOnViewFace: 0,
  } satisfies Record<ExportIssueCode, 0>) as ExportIssueCode[];

  const causes = ['layerStep', 'base', 'band', 'firstBand'];

  it('has a reason and a fix for every code and offLayerGrid cause in both languages', () => {
    const issues: ExportIssue[] = [
      ...codes
        .filter((code) => code !== 'offLayerGrid')
        .map((code) => ({ code, severity: 'warn' as const, filamentId: 'bambu-white', count: 3 })),
      ...causes.map((cause) => ({ code: 'offLayerGrid' as const, severity: 'warn' as const, cause, count: 3 })),
    ];
    for (const t of [zh, en]) {
      const seen = new Set<string>();
      for (const issue of issues) {
        const { reason, fix } = issueText(issue, plan(), filaments, t, true);
        seen.add(reason);
        for (const s of [reason, fix]) {
          expect(s).not.toMatch(/^export\./);
          expect(s).not.toMatch(/[{}]/);
        }
      }
      expect(seen.size).toBe(issues.length);
    }
  });

  it('names the filament, the step and the cells', () => {
    const p = plan({ layerHeight: 0.12 });
    expect(
      issueText({ code: 'filamentNotInAms', severity: 'error', filamentId: 'bambu-black' }, p, filaments, zh),
    ).toEqual({ reason: 'PLA Basic Black 不在 AMS 里，打印时会用成 1 号槽的料', fix: '把它放进 AMS 再导出' });
    const base = { code: 'offLayerGrid' as const, severity: 'warn' as const, cause: 'base', filamentId: 'bambu-white', count: 12 };
    expect(issueText(base, p, filaments, zh, true).reason).toBe('底层 PLA Basic Jade White 的厚度和层高对不上（12 格）');
    const band = { code: 'offLayerGrid' as const, severity: 'warn' as const, cause: 'band', count: 1 };
    expect(issueText(band, p, filaments, en, true).reason).toBe("Some color layers don't line up with the 0.12 mm layer height (1 cell)");
    expect(issueText(band, p, filaments, zh).reason).toBe('有的颜色层和 0.12 mm 的层高对不上');
  });

  it('blocks only on errors and counts the rest', () => {
    const p = plan({
      issues: [
        { code: 'offLayerGrid', severity: 'warn', count: 2 },
        { code: 'whiteCapNoWhite', severity: 'error' },
        { code: 'filamentNotInAms', severity: 'error', filamentId: 'bambu-black', extruder: 5 },
      ],
    });
    expect(blockingIssues(p)).toHaveLength(2);
    expect(blockedText(p, filaments, zh)).toBe('暂时不能导出 3MF：最后要盖一层白色，但 AMS 和底层里都没有白色，另有 1 个问题');
    expect(blockedText(plan({ issues: [{ code: 'emptyColumns', severity: 'warn', count: 1 }] }), filaments, zh)).toBeNull();
  });
});

const plain = (s: string | null) => s?.replaceAll('\u00a0', ' ');

describe('summary lines', () => {
  it('gives the whole time when it knows it, else what the swaps take', () => {
    expect(estimateText(plan(), zh)).toBeNull();
    const swaps = { toolChanges: 27, purgeGrams: 14.85, purgeMinutes: 40.5 };
    expect(plain(estimateText(plan(swaps), zh))).toBe('换料约 27 次，光换料就要 40 分钟，多用 15 g 耗材');
    expect(plain(estimateText(plan({ ...swaps, minutes: 83 }), zh))).toBe('打印约 1 小时 25 分 · 换料约 27 次，多用 15 g 耗材');
    expect(plain(estimateText(plan({ minutes: 22 }), en))).toBe('About 20 min to print');
  });

  it('spells out the slicer settings written into the 3MF', () => {
    expect(slicerText(plan(), zh)).toBe('0.4\u00a0mm 喷嘴\u00a0· 层高 0.08\u00a0mm\u00a0· 首层 0.20\u00a0mm\u00a0· 100%\u00a0填充');
  });

  it('reports the grid and its pitch', () => {
    expect(gridText({ width: 200, height: 150, cellMm: 0.4 }, 80, 60, zh)).toBe('网格 200 × 150 · 0.40 mm');
    expect(gridText({ width: 480, height: 320 }, 80, 53, zh)).toBe('网格 480 × 320 · 0.17 mm');
    expect(gridText({ width: 480, height: 320 }, 80, 80, en)).toBe('Grid 480 × 320 · 0.17 × 0.25 mm');
  });

  it('leaves unknown placeholders alone', () => {
    expect(fill('{a} and {b}', { a: 1 })).toBe('1 and {b}');
    const cells = (n: number) => fill('{n} {n|cell has|cells have} no layers', { n });
    expect([cells(0), cells(1), cells(2)]).toEqual([
      '0 cells have no layers',
      '1 cell has no layers',
      '2 cells have no layers',
    ]);
  });
});
