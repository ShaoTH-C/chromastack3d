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
  const predictions = (library: Map<string, Filament>) => {
    const [r, g, b] = board.backing;
    const plate = compositeStackKM([{ filamentId: card.base, thickness: board.baseMm }], library, linearToRgb({ r, g, b }));
    return other.map(([digits, hex]) => {
      const layers = [...digits].map(d => ({ filamentId: board.filaments[Number(d)], thickness: board.layerMm }));
      const rgb = compositeStackKM(layers, library, plate);
      return { color: rgbToHex(rgb), error: deltaE2000(rgbToLab(rgb), rgbToLab(hexToRgb(hex))) };
    });
  };
  const initial = predictions(before);
  const fitted = predictions(after);
  const samples = other.map(([digits, photo], i) => {
    const { a, b } = rgbToLab(hexToRgb(photo));
    const hue = (Math.atan2(b, a) + 2 * Math.PI) % (2 * Math.PI);
    return { digits, photo, hue, initial: initial[i], fitted: fitted[i] };
  });
  return { name: card.name, x: initial.map(p => p.error), y: fitted.map(p => p.error), samples };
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

const chart = series.map(({ name, x, y, samples }, i) => {
  const ordered = [...samples].sort((a, b) => a.hue - b.hue);
  const improved = samples.filter(p => p.fitted.error < p.initial.error).length;
  const height = (error: number) => +(155 - error * 112 / limit).toFixed(2);
  const ticks = [];
  for (let j = 0; j <= limit; j += 10) {
    ticks.push(`<path d="M108 ${height(j)}h784" stroke="#d3dee6"/>
<text x="94" y="${height(j) + 5}" text-anchor="end">${j}</text>`);
  }
  const columns = ordered.map(({ digits, initial, fitted, photo }, j) => {
    const y0 = height(initial.error);
    const y1 = height(fitted.error);
    return `<g transform="translate(${115 + 14 * j} 0)">
<title>${name} ${digits} · ΔE₀₀ ${initial.error.toFixed(2)} → ${fitted.error.toFixed(2)}</title>
<path d="M0 ${y0}V${y1}" stroke="#889bad" stroke-width="1.5"/>
<circle cy="${y0}" r="3.5" fill="white" stroke="#b04d14" stroke-width="1.8"/>
<circle cy="${y1}" r="3" fill="#00689b"/>
<path fill="${initial.color}" d="M-7 168h14v22h-14z"/>
<path fill="${photo}" d="M-7 190h14v22h-14z"/>
<path fill="${fitted.color}" d="M-7 212h14v22h-14z"/>
</g>`;
  });
  return `<g transform="translate(0 ${52 + i * 260})">
<text x="28" y="21" font-size="20" font-weight="bold">${name}</text>
<text x="108" y="21" font-size="19">Mean ΔE₀₀   ${mean(x)} → ${mean(y)}</text>
<text x="892" y="21" text-anchor="end" font-weight="bold">${improved} of ${samples.length} closer to the photo</text>
${ticks.join('\n')}
<path d="M108 43V155H892" fill="none" stroke="#183449"/>
<g text-anchor="end"><text x="94" y="185">Before</text><text x="94" y="207" font-weight="bold">Photo</text><text x="94" y="229">After</text></g>
${columns.join('\n')}
</g>`;
});
write('calibration-swatches', 575, 'Predicted and photographed colors for 112 filament stacks',
  'Each column shows one stack. The marks plot error before and after fitting. The middle strip is the photographed color, with predictions above and below it.', `
<text x="28" y="29" font-weight="bold">Color error (ΔE₀₀)</text>
<circle cx="229" cy="23" r="4.5" fill="white" stroke="#b04d14" stroke-width="2"/>
<text x="241" y="29">Before</text>
<circle cx="321" cy="23" r="4" fill="#00689b"/>
<text x="333" y="29">After</text>
<text x="892" y="29" text-anchor="end">One stack per column, ordered by photo hue</text>
<path d="M28 45H892M28 306H892" stroke="#acbfce"/>
${chart.join('\n')}`);
