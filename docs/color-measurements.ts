// npm exec --offline -- jiti docs/color-measurements.ts
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boards } from '../src/lib/color/__tests__/fixtures/pla-basic-stacks.json';
import { hexToRgb, linearToRgb, rgbToLab } from '../src/lib/color/conversion';
import { deltaE2000 } from '../src/lib/color/deltaE';
import { compositeStackKM } from '../src/lib/color/mixing';
import { DEFAULT_FILAMENTS } from '../src/lib/filaments/defaults';

const library = new Map(DEFAULT_FILAMENTS.map((f) => [f.id, f]));
const colors = ['#0669ad', '#bc4e12', '#00826d'];
assert.deepEqual(boards.map((b) => b.name), ['CMYW', 'RYBW', '8 colors']);

const series = boards.map(({ name, backing, baseMm, layerMm, stacks, filaments }, i) => {
  assert.equal(stacks.length, 64);
  assert.equal(baseMm.toFixed(2), '0.80');
  assert.equal(layerMm.toFixed(2), '0.08');
  assert.equal(new Set(stacks.map(([digits]) => digits)).size, stacks.length);
  assert.ok(filaments.every((id) => library.get(id)?.km));
  const [r, g, b] = backing;
  const base = compositeStackKM([{ filamentId: 'bambu-white', thickness: baseMm }], library, linearToRgb({ r, g, b }));
  const points = stacks.map(([digits, hex]) => {
    assert.equal(digits.length, 5);
    assert.match(hex, /^#[0-9a-f]{6}$/i);
    const layers = [...digits].map((d) => ({ filamentId: filaments[Number(d)], thickness: layerMm }));
    assert.ok(layers.every((layer) => library.has(layer.filamentId)));
    const photo = rgbToLab(hexToRgb(hex));
    const model = rgbToLab(compositeStackKM(layers, library, base));
    const error = deltaE2000(model, photo);
    assert.ok(error >= 0 && error <= 12 && [model.l, photo.l].every((v) => v >= 0 && v <= 100));
    return { hex, photo: photo.l, model: model.l, error };
  });
  const errors = points.map((p) => p.error).sort((a, b) => a - b);
  const mean = errors.reduce((sum, e) => sum + e, 0) / errors.length;
  return { name, points, errors, mean, color: colors[i] };
});

const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="880" height="466" viewBox="0 0 880 466" role="img" aria-labelledby="title desc">',
  '<title id="title">ChromaStack3D color model fit on 192 photographed PLA Basic patches</title>',
  '<desc id="desc">Lightness from the Kubelka–Munk model compared with photographs, and the cumulative distribution of CIEDE2000 color differences. Five 0.08 mm layers on a 0.80 mm white base. These patches come from the fitting data. Source ChromaPrint3D by Neroued, Apache-2.0.</desc>',
  '<rect width="880" height="466" fill="white"/>',
  '<g font-family="Arial, Helvetica, sans-serif" fill="#182632" font-size="15">',
];
const top = 52;
const bottom = 362;
const height = bottom - top;
const y = (v: number) => bottom - height * v / 100;
const fmt = (v: number) => Number(v.toFixed(2));

function text(x: number, y: number, value: string | number, anchor = 'middle', attrs = '') {
  svg.push(`<text x="${x}" y="${y}" text-anchor="${anchor}"${attrs}>${value}</text>`);
}

function path(d: string, stroke: string, width = 1, attrs = '') {
  svg.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}"${attrs}/>`);
}

function axes(left: number, width: number, title: string, xlabel: string, ylabel: string, ticks: number[]) {
  const right = left + width;
  const x = (v: number) => left + width * v / ticks[ticks.length - 1];
  text(left, 30, title, 'start', ' font-size="19" font-weight="bold"');
  text(left + width / 2, 410, xlabel, 'middle', ' font-size="17"');
  const cy = (top + bottom) / 2;
  text(left - 53, cy, ylabel, 'middle', ` font-size="17" transform="rotate(-90 ${left - 53} ${cy})"`);
  for (const v of [0, 20, 40, 60, 80, 100]) {
    if (v > 0 && v < 100) path(`M${left} ${y(v)}H${right}`, '#dfe5e9');
    text(left - 10, y(v) + 5, v, 'end');
    path(`M${left - 5} ${y(v)}h5M${right} ${y(v)}h-5`, '#273746');
  }
  for (const v of ticks) {
    text(x(v), bottom + 22, v);
    path(`M${x(v)} ${bottom}v5M${x(v)} ${top}v5`, '#273746');
  }
  path(`M${left} ${top}H${right}V${bottom}H${left}Z`, '#273746', 1.25);
  return x;
}

const light = axes(76, height, 'A. Lightness', 'L* from photograph', 'Predicted L*', [0, 20, 40, 60, 80, 100]);
path(`M${light(0)} ${bottom}L${light(100)} ${top}M91 103h32`, '#566570', 1.5, ' stroke-dasharray="5 4"');
text(131, 108, 'Equal lightness', 'start');
text(131, 82, 'Photo color', 'start');
const points = series.flatMap((s) => s.points);
svg.push('<g stroke="#132e40" stroke-opacity="0.65" stroke-width="0.75">');
for (const { photo, model, hex } of points) {
  svg.push(`<circle cx="${fmt(light(photo))}" cy="${fmt(y(model))}" r="3.9" fill="${hex}" fill-opacity="0.9"/>`);
}
const swatches = [63, 32, 17];
swatches.forEach((index, i) => {
  svg.push(`<circle cx="${96 + 11 * i}" cy="77" r="4.3" fill="${points[index].hex}"/>`);
});
svg.push('</g>');

const diff = axes(486, 360, 'B. Color difference', 'CIEDE2000 (ΔE₀₀)', 'Cumulative share of patches (%)', [0, 2, 4, 6, 8, 10, 12]);
text(647, 229, 'Board', 'start', ' font-weight="bold"');
text(830, 229, 'Mean ΔE₀₀', 'end', ' font-weight="bold"');
path('M647 238H830', '#abb7c1');
for (let i = series.length - 1; i >= 0; i--) {
  const { name, color, errors, mean } = series[i];
  const level = (n: number) => fmt(y(100 * n / errors.length));
  const row = 261 + i * 29;
  const steps = errors.map((e, j) => `H${fmt(diff(e))}V${level(j + 1)}`).join('');
  path(`M${diff(0)} ${bottom}${steps}H${diff(12)}M647 ${row - 5}h29`, color, 2, ' stroke-linejoin="round"');
  const marker = [
    '<circle r="3.8"/>',
    '<path d="M0 -5L4.6 3.6H-4.6Z"/>',
    '<rect x="-3.5" y="-3.5" width="7" height="7"/>',
  ][i];
  const at = (x: number, y: number) => svg.push(`<g transform="translate(${x} ${y})" fill="${color}" stroke="white" stroke-width="0.75">${marker}</g>`);
  for (const count of [8, 24, 40, 56]) at(fmt(diff(errors[count - 1])), level(count));
  at(661, row - 5);
  text(684, row, name, 'start');
  text(830, row, mean.toFixed(2), 'end');
}
path('M30 429H850', '#d4dde4');
text(440, 452, '192 PLA Basic patches used for fitting (64 per board) · 5 × 0.08 mm on 0.80 mm white PLA · ChromaPrint3D',
  'middle', ' fill="#435562"');
svg.push('</g>', '</svg>', '');
writeFileSync(join(__dirname, 'color-measurements.svg'), svg.join('\n'));
