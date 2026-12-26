import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardMm, layoutCard, makeCardSpec, markRects, stackReflectance, STACK_LAYERS } from '../src/lib/calibration/card';
import { fitCard } from '../src/lib/calibration/fit';
import { boards as cards } from '../src/lib/calibration/__tests__/fixtures/card-stacks.json';
import { boards } from '../src/lib/color/__tests__/fixtures/pla-basic-stacks.json';
import { hexToRgb, linearToRgb, rgbToHex, rgbToLab } from '../src/lib/color/conversion';
import { deltaE2000 } from '../src/lib/color/deltaE';
import { compositeStackKM, type Filament } from '../src/lib/color/mixing';
import { DEFAULT_FILAMENTS } from '../src/lib/filaments/defaults';

const stock = new Map(DEFAULT_FILAMENTS.map(f => [f.id, f]));
const white = 'bambu-white';
const spec = makeCardSpec([white, 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'], white, stock)!;
const card = layoutCard(spec);
const color = (stack: string[]) => {
  const [r, g, b] = stackReflectance(stack, white, stock, undefined, cardMm());
  return rgbToHex(linearToRgb({ r, g, b }));
};
const base = color(Array(STACK_LAYERS).fill(white));
const ink = color(spec.mark);
const rects = [...markRects(card).map(rect => ({ ...rect, fill: ink })),
  ...card.patches.map(p => ({ ...p, fill: color(p.stack) }))];
const face = rects.map(({ x0, x1, y0, y1, fill }) =>
  `<rect x="${x0}" y="${y0}" width="${(x1 - x0).toFixed(2)}" height="${(y1 - y0).toFixed(2)}" fill="${fill}"/>`).join('\n');

function write(name: string, height: number, title: string, desc: string, body: string) {
  writeFileSync(join(__dirname, name + '.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="920" height="${height}" viewBox="0 0 920 ${height}" role="img" aria-labelledby="title desc">
<title id="title">${title}</title>
<desc id="desc">${desc}</desc>
<rect width="920" height="${height}" fill="#fff"/>
<g font-family="Arial, Helvetica, sans-serif" font-size="16" fill="#183449">
${body.trim()}
</g>
</svg>
`);
}

write('calibration', 352, 'One filament profile, three ways to predict color',
  'The app fits absorption and scattering from a front-lit photograph of a printed card. The same profiles drive reflection, transmission and sidewall color predictions.', `
<defs>
  <marker id="tip" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#345f78"/></marker>
  <g id="stack" stroke="#fff" stroke-width="1">
    <rect width="110" height="10" fill="#00a4c6"/>
    <rect y="10" width="110" height="10" fill="#ecd135"/>
    <rect y="20" width="110" height="10" fill="#00a4c6"/>
    <rect y="30" width="110" height="10" fill="#ecd135"/>
  </g>
</defs>
<text x="30" y="36" font-size="19" font-weight="bold">01   Print a reference card</text>
<g transform="translate(30 57) scale(2.25)">
  <rect width="${card.width}" height="${card.height}" rx="1.5" fill="${base}" stroke="#8094a2" stroke-width=".5"/>
  ${face}
</g>
<text x="30" y="220">${card.patches.length} patches · ${card.width} × ${card.height} mm</text>
<text x="30" y="244" fill="#476174">Four-spool card preview</text>
<path d="M308 28V269M602 28V269" stroke="#d2dfe7"/>
<text x="332" y="36" font-size="19" font-weight="bold">02   Fit each filament</text>
<g text-anchor="middle">
  <rect x="332" y="58" width="246" height="42" rx="5" fill="#eff5fa" stroke="#6287a4"/>
  <text x="455" y="84">Front-lit photograph</text>
  <rect x="332" y="125" width="246" height="42" rx="5" fill="#eff5fa" stroke="#6287a4"/>
  <text x="455" y="151">Sample against local white</text>
  <rect x="332" y="192" width="246" height="62" rx="5" fill="#e3f5ee" stroke="#17816a"/>
  <text x="455" y="217" font-weight="bold">Absorption + scattering</text>
  <text x="455" y="240">K and S for R, G and B</text>
</g>
<text x="625" y="36" font-size="19" font-weight="bold">03   Predict print color</text>
<use href="#stack" x="625" y="84"/>
<use href="#stack" x="625" y="155"/>
<use href="#stack" x="625" y="226"/>
<g stroke="#345f78" stroke-width="2" marker-end="url(#tip)" fill="none">
  <path d="M455 101V121"/><path d="M455 168V188"/>
  <path d="M642 53L681 104L719 53"/>
  <path d="M681 207V133"/>
  <path d="M639 247H754"/>
</g>
<g font-size="16" font-weight="bold">
  <text x="758" y="87">Flat print</text><text x="758" y="157">Backlit panel</text><text x="758" y="232">3D sidewall</text>
</g>
<g fill="#476174">
  <text x="758" y="111">Reflected light</text><text x="758" y="181">Transmitted light</text><text x="758" y="256">Layer ratio</text>
</g>
<path d="M30 293H890" stroke="#c4d3dd"/>
<text x="460" y="328" text-anchor="middle">The photo measures the front face. Backlighting and sidewall colors are predictions from the fitted profiles.</text>
`);

const series = cards.map(card => {
  const board = boards.find(b => b.name === card.name)!;
  assert.deepEqual(card.filaments, board.filaments);
  const before = new Map<string, Filament>();
  for (const id of card.filaments) {
    const f = stock.get(id)!;
    before.set(id, id === card.base ? f : { ...f, km: undefined });
  }
  const observations = card.patches.map(([digits, ratio]) => ({
    stack: [...(digits as string)].map(d => card.filaments[Number(d)]),
    ratio: ratio as [number, number, number],
  }));
  const fit = fitCard({ baseId: card.base, filaments: before, observations, baseMm: card.baseMm });
  const after = new Map(before);
  for (const spool of fit.spools) after.set(spool.id, { ...before.get(spool.id)!, km: spool.km });
  const used = new Set(card.patches.map(([digits]) => digits));
  const other = board.stacks.filter(([digits]) => !used.has(digits));
  assert.equal(used.size, 45);
  assert.equal(other.length, 56);
  const errors = (library: Map<string, Filament>) => {
    const [r, g, b] = board.backing;
    const plate = compositeStackKM([{ filamentId: card.base, thickness: board.baseMm }], library, linearToRgb({ r, g, b }));
    return other.map(([digits, hex]) => {
      const layers = [...digits].map(d => ({ filamentId: board.filaments[Number(d)], thickness: board.layerMm }));
      return deltaE2000(rgbToLab(compositeStackKM(layers, library, plate)), rgbToLab(hexToRgb(hex)));
    });
  };
  return { name: card.name, x: errors(before), y: errors(after) };
});

const mean = (a: number[]) => (a.reduce((s, e) => s + e, 0) / a.length).toFixed(2);
const step = 5;
const limit = step * Math.ceil(Math.max(...series.flatMap(s => [...s.x, ...s.y])) / step);
const scale = (x: number) => +(x * 272 / limit).toFixed(2);
const panels = series.map(({ name, x, y }, i) => {
  const ticks = [];
  for (let j = 0; j <= limit; j += step) {
    const a = scale(j);
    ticks.push(`<path d="M${a} 0v272M0 ${272 - a}h272" stroke="#dfe6ec"/>
<text x="${a}" y="293" text-anchor="middle">${j}</text>
<text x="-10" y="${277 - a}" text-anchor="end">${j}</text>`);
  }
  const points = x.map((v, j) => `<circle cx="${scale(v)}" cy="${272 - scale(y[j])}" r="4.1"/>`);
  return `<g transform="translate(${102 + i * 453} 78)">
<text y="-47" font-size="19" font-weight="bold">${name} · 56 stacks</text>
<text y="-20">Mean ΔE₀₀   ${mean(x)} → ${mean(y)}</text>
${ticks.join('\n')}
<rect width="272" height="272" fill="none" stroke="#183449"/>
<path d="M0 272L272 0" stroke="#546979" stroke-width="1.4" stroke-dasharray="6 4"/>
<g fill="${i ? '#bb4d13' : '#006aaa'}" fill-opacity=".74" stroke="#fff" stroke-width=".6">${points.join('\n')}</g>
<text x="136" y="321" text-anchor="middle">Before calibration (ΔE₀₀)</text>
<text transform="translate(-50 136) rotate(-90)" text-anchor="middle">After calibration (ΔE₀₀)</text>
</g>`;
});
write('calibration-errors', 460, 'Color error before and after fitting the calibration card',
  'Each dot represents a front-lit stack excluded from its 45-patch fit. Points below the diagonal improved.',
  panels.join('\n') + `
<path d="M32 415H888" stroke="#c4d3dd"/>
<text x="460" y="443" text-anchor="middle">Below the dashed line, calibration reduced error. Both sets use ChromaPrint3D PLA Basic photographs.</text>`);
