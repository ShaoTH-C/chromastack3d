import { hexToRgb, rgbToHex, rgbToLab } from '../../lib/color/conversion';
import { deltaE2000 } from '../../lib/color/deltaE';
import { composite, type Filament, type Layer, type PrintSettings } from '../../lib/color/mixing';
import type { PdfPage } from '../../lib/export/pdfFile';
import { capThickness, printedColumn, type PrintPlan } from '../../lib/export/printPlan';
import { binColors } from '../../lib/export/thumbnail';
import type { BatchSolveResult, HeightMap, QuantizedImage } from '../../lib/image/contract';
import type { Outlines } from '../../lib/image/outlines';
import { binPaths, fillBins, outlinesFor } from '../../lib/image/paintOutlines';
import { SURFACES } from '../../store/defaults';
import { estimateText, fill, layersText, slicerText } from './planView';

type Translate = (key: string) => string;

export interface SheetBand {
  name: string;
  hex: string;
  from: number;
  to: number;
  mm: number;
}

export interface SheetColor {
  target: string;
  predicted: string;
  deltaE: number;
  bands: SheetBand[];
}

export interface Sheet {
  title: string;
  facts: string[];
  spools: { where: string; name: string; hex: string }[];
  colors: SheetColor[];
  note: string;
  picture?: { width: number; height: number; outlines: Outlines; colors: Uint8ClampedArray };
}

export interface SheetContext {
  plan: PrintPlan;
  filaments: Map<string, Filament>;
  settings: PrintSettings;
  baseFilamentId: string | null;
  t: Translate;
}

export function sheetBands(layers: Layer[], c: SheetContext): SheetBand[] {
  const { layerHeight: step, firstLayerHeight: first } = c.plan;
  const layerAt = (z: number) => (z < 1e-6 ? 0 : 1 + Math.max(0, Math.round((z - first) / step)));
  return printedColumn(layers, {
    baseFilamentId: c.baseFilamentId,
    printFlipped: c.settings.printFlipped,
    capFilamentId: c.plan.capFilamentId,
    capMm: capThickness(c.settings),
  }).map((b) => {
    const f = c.filaments.get(b.filamentId);
    return {
      name: f?.name ?? b.filamentId,
      hex: f?.hex ?? '#888888',
      from: layerAt(b.zLow) + 1,
      to: layerAt(b.zHigh),
      mm: b.zHigh - b.zLow,
    };
  });
}

function noteKey(s: PrintSettings): string {
  if (s.viewingMode === 'transmissive') return 'sheet.note.backlit';
  return rgbToHex(s.base) === rgbToHex(SURFACES.dark) ? 'sheet.note.dark' : 'sheet.note';
}

function common(c: SheetContext, size: string): Pick<Sheet, 'facts' | 'spools' | 'note'> {
  const facts = [size, slicerText(c.plan, c.t), estimateText(c.plan, c.t)];
  return {
    note: c.t(noteKey(c.settings)),
    facts: facts.filter((s): s is string => s !== null),
    spools: c.plan.extruders.map((e) => {
      const f = c.filaments.get(e.filamentId);
      const where = e.inAms ? `AMS ${e.extruder}` : c.t('export.notInAms');
      return { where, name: f?.name ?? e.filamentId, hex: f?.hex ?? '#888888' };
    }),
  };
}

export function swatchSheet(c: SheetContext, layers: Layer[], targetHex: string, diameter: number): Sheet {
  const predicted = composite(layers, c.filaments, c.settings);
  return {
    title: c.t('sheet.swatch'),
    ...common(c, `⌀ ${diameter} × ${c.plan.maxHeight.toFixed(2)} mm`),
    colors: [
      {
        target: targetHex,
        predicted: rgbToHex(predicted),
        deltaE: deltaE2000(rgbToLab(predicted), rgbToLab(hexToRgb(targetHex))),
        bands: sheetBands(layers, c),
      },
    ],
  };
}

export function imageSheet(c: SheetContext, q: QuantizedImage, batch: BatchSolveResult, hm: HeightMap): Sheet {
  const recipes = new Map(batch.recipes.map((r) => [r.binId, r]));
  const sheet = common(c, `${hm.physicalWidth} × ${hm.physicalHeight} × ${c.plan.maxHeight.toFixed(2)} mm`);
  const summary = fill(c.t('colors.summary'), {
    mean: batch.meanDeltaE.toFixed(1),
    max: batch.maxDeltaE.toFixed(1),
  });
  return {
    title: c.t('sheet.image'),
    ...sheet,
    facts: [...sheet.facts, summary],
    colors: q.bins.flatMap((bin) => {
      const r = recipes.get(bin.id);
      if (!r) return [];
      return [{ target: bin.hex, predicted: rgbToHex(r.predicted), deltaE: r.deltaE, bands: sheetBands(r.layers, c) }];
    }),
    picture: {
      width: hm.width,
      height: hm.height,
      outlines: outlinesFor(hm),
      colors: binColors(recipes),
    },
  };
}

// A4 in points
const W = 595;
const H = 842;
const MARGIN = 44;
const FOOT = 34;
const PX = 3;
const ROW = 26;
const GAP = 22;
const COL = (W - 2 * MARGIN - GAP) / 2;

export function splitPages(count: number, firstTop: number): number[] {
  const fits = (top: number) => 2 * Math.max(0, Math.floor((H - FOOT - MARGIN / 2 - top) / ROW));
  const pages = [Math.min(count, fits(firstTop))];
  let left = count - pages[0];
  while (left > 0) {
    const n = Math.min(left, fits(MARGIN));
    pages.push(n);
    left -= n;
  }
  return pages;
}

const INK = '#15151c';
const GREY = '#6c6c7a';
const LINE = '#dcdce2';

const inkOn = (hex: string) => {
  const { r, g, b } = hexToRgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.55 ? INK : '#ffffff';
};

class Page {
  readonly canvas = document.createElement('canvas');
  private readonly c: CanvasRenderingContext2D;
  private readonly font = getComputedStyle(document.body).fontFamily;

  constructor() {
    this.canvas.width = W * PX;
    this.canvas.height = H * PX;
    const c = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!c) throw new Error('no 2D canvas');
    this.c = c;
    c.scale(PX, PX);
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, W, H);
  }

  text(s: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: string; align?: CanvasTextAlign; max?: number } = {}) {
    const { c } = this;
    c.font = `${o.bold ? 600 : 400} ${o.size ?? 10}px ${this.font}`;
    c.fillStyle = o.color ?? INK;
    c.textAlign = o.align ?? 'left';
    let shown = s;
    if (o.max) while (shown.length > 1 && c.measureText(shown).width > o.max) shown = `${shown.slice(0, -2)}…`;
    c.fillText(shown, x, y);
  }

  widest(texts: string[], size: number): number {
    this.c.font = `400 ${size}px ${this.font}`;
    return Math.max(0, ...texts.map((s) => this.c.measureText(s).width));
  }

  wrap(s: string, size: number, max: number): string[] {
    this.c.font = `400 ${size}px ${this.font}`;
    const lines: string[] = [];
    for (const word of s.split(' ')) {
      const longer = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
      if (lines.length && this.c.measureText(longer).width <= max) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    return lines;
  }

  box(x: number, y: number, w: number, h: number, hex: string) {
    this.c.fillStyle = hex;
    this.c.fillRect(x, y, w, h);
    this.c.strokeStyle = 'rgba(0,0,0,0.25)';
    this.c.lineWidth = 0.5;
    this.c.strokeRect(x, y, w, h);
  }

  line(y: number, x0 = MARGIN, x1 = W - MARGIN) {
    this.c.strokeStyle = LINE;
    this.c.lineWidth = 0.6;
    this.c.beginPath();
    this.c.moveTo(x0, y);
    this.c.lineTo(x1, y);
    this.c.stroke();
  }

  picture(p: NonNullable<Sheet['picture']>, x: number, y: number, maxW: number, maxH: number): [number, number] {
    const s = Math.min(maxW / p.width, maxH / p.height);
    this.c.save();
    this.c.translate(x, y);
    fillBins(this.c, binPaths(p.outlines, p.colors.length / 4), p.colors, p.outlines, p.width * s, p.height * s);
    this.c.restore();
    return [p.width * s, p.height * s];
  }

  pixels(): PdfPage {
    const { width, height } = this.canvas;
    return { width, height, rgba: this.c.getImageData(0, 0, width, height).data };
  }
}

function heading(p: Page, sheet: Sheet, date: string): number {
  p.text(sheet.title, MARGIN, MARGIN + 18, { size: 21, bold: true });
  p.text('ChromaStack3D', W - MARGIN, MARGIN + 8, { size: 10, bold: true, align: 'right' });
  p.text(date, W - MARGIN, MARGIN + 22, { size: 9, color: GREY, align: 'right' });
  p.line(MARGIN + 32);
  return MARGIN + 50;
}

function spoolList(p: Page, sheet: Sheet, x: number, top: number, width: number): number {
  let y = top;
  const nameAt = 30 + p.widest(sheet.spools.map((s) => s.where), 9.5);
  for (const s of sheet.spools) {
    p.box(x, y, 13, 13, s.hex);
    p.text(s.where, x + 21, y + 10, { size: 9.5, color: GREY });
    p.text(s.name, x + nameAt, y + 10, { size: 10, max: width - nameAt });
    y += 20;
  }
  return y;
}

function facts(p: Page, sheet: Sheet, x: number, top: number, width: number): number {
  const [size, ...rest] = sheet.facts;
  p.text(size, x, top + 9, { size: 12, bold: true });
  let y = top + 20;
  for (const line of rest.flatMap((s) => p.wrap(s, 9.5, width))) {
    p.text(line, x, y + 9, { size: 9.5, color: GREY });
    y += 15;
  }
  return y;
}

function swatchPage(sheet: Sheet, t: Translate, date: string): Page {
  const p = new Page();
  const [color] = sheet.colors;
  let y = heading(p, sheet, date);
  const patch = 92;
  [
    { label: t('result.target'), hex: color.target },
    { label: t('result.predicted'), hex: color.predicted },
  ].forEach((s, i) => {
    const x = MARGIN + i * patch;
    p.box(x, y, patch, patch, s.hex);
    p.text(s.label, x, y + patch + 15, { size: 10 });
    p.text(s.hex.toUpperCase(), x, y + patch + 28, { size: 9, color: GREY });
  });
  const right = MARGIN + 2 * patch + 28;
  const width = W - MARGIN - right;
  p.text(`ΔE ${color.deltaE.toFixed(1)}`, right, y + 18, { size: 20, bold: true });
  const below = facts(p, sheet, right, y + 32, width);
  y = Math.max(y + patch + 48, spoolList(p, sheet, right, below + 8, width) + 28);

  p.text(t('sheet.order'), MARGIN, y, { size: 11, bold: true });
  y += 10;
  for (const b of color.bands) {
    p.line(y);
    p.box(MARGIN, y + 5.5, 22, 13, b.hex);
    p.text(b.name, MARGIN + 32, y + 16, { size: 10, max: 200 });
    const at = b.from === b.to ? fill(t('sheet.layer'), { n: b.from }) : fill(t('sheet.layers'), { n: `${b.from}–${b.to}` });
    p.text(at, MARGIN + 340, y + 16, { size: 10, align: 'right' });
    p.text(layersText(b.to - b.from + 1, t), MARGIN + 425, y + 16, { size: 10, align: 'right', color: GREY });
    p.text(`${b.mm.toFixed(2)} mm`, W - MARGIN, y + 16, { size: 10, align: 'right', color: GREY });
    y += 24;
  }
  p.line(y);
  return p;
}

function colorCell(p: Page, c: SheetColor, x: number, y: number) {
  p.box(x, y + 4, 17, 16, c.target);
  p.box(x + 17, y + 4, 17, 16, c.predicted);
  const room = COL - 34 - 10 - 44;
  const min = 13;
  const total = c.bands.reduce((s, b) => s + b.mm, 0) || 1;
  const spare = Math.max(0, room - min * c.bands.length);
  let at = x + 44;
  for (const b of c.bands) {
    const w = min + (spare * b.mm) / total;
    p.box(at, y + 5, w, 14, b.hex);
    p.text(String(b.to - b.from + 1), at + w / 2, y + 15.2, { size: 8.5, align: 'center', color: inkOn(b.hex) });
    at += w;
  }
  p.text(`ΔE ${c.deltaE.toFixed(1)}`, x + COL, y + 15.5, { size: 9, align: 'right', color: GREY });
}

function imagePages(sheet: Sheet, t: Translate, date: string): Page[] {
  const first = new Page();
  let y = heading(first, sheet, date);
  const [w, h] = sheet.picture ? first.picture(sheet.picture, MARGIN, y, 236, 210) : [0, 0];
  const x = MARGIN + (w ? w + 24 : 0);
  const below = spoolList(first, sheet, x, facts(first, sheet, x, y, W - MARGIN - x) + 8, W - MARGIN - x);
  y = Math.max(y + h, below) + 26;
  first.text(t('sheet.colors'), MARGIN, y, { size: 11, bold: true });
  first.text(t('sheet.colorsHint'), W - MARGIN, y, { size: 9, color: GREY, align: 'right' });
  y += 8;

  const pages: Page[] = [];
  let done = 0;
  for (const n of splitPages(sheet.colors.length, y)) {
    const p = pages.length === 0 ? first : new Page();
    const top = pages.length === 0 ? y : MARGIN;
    for (let i = 0; i < n; i++) {
      colorCell(p, sheet.colors[done + i], MARGIN + (i % 2) * (COL + GAP), top + Math.floor(i / 2) * ROW);
    }
    pages.push(p);
    done += n;
  }
  return pages;
}

export function sheetPages(sheet: Sheet, t: Translate, date = new Date()): { pages: PdfPage[]; title: string } {
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const pages = sheet.picture ? imagePages(sheet, t, day) : [swatchPage(sheet, t, day)];
  pages.forEach((p, i) => {
    p.text(sheet.note, MARGIN, H - FOOT, { size: 8.5, color: GREY });
    if (pages.length > 1) p.text(`${i + 1} / ${pages.length}`, W - MARGIN, H - FOOT, { size: 8.5, color: GREY, align: 'right' });
  });
  return { pages: pages.map((p) => p.pixels()), title: `ChromaStack3D · ${sheet.title}` };
}
