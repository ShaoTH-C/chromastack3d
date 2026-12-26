import type { NamedColor } from '../image/contract';
import { hexToRgb, rgbToLab, type RGB } from './conversion';
import { deltaE2000 } from './deltaE';

export interface NamedEntry extends NamedColor {
  zh?: string;
}

const CSS_COLORS: ReadonlyArray<[string, string]> = [
  ['aliceblue',           '#f0f8ff'],
  ['antiquewhite',        '#faebd7'],
  ['aqua',                '#00ffff'],
  ['aquamarine',          '#7fffd4'],
  ['azure',               '#f0ffff'],
  ['beige',               '#f5f5dc'],
  ['bisque',              '#ffe4c4'],
  ['black',               '#000000'],
  ['blanchedalmond',      '#ffebcd'],
  ['blue',                '#0000ff'],
  ['blueviolet',          '#8a2be2'],
  ['brown',               '#a52a2a'],
  ['burlywood',           '#deb887'],
  ['cadetblue',           '#5f9ea0'],
  ['chartreuse',          '#7fff00'],
  ['chocolate',           '#d2691e'],
  ['coral',               '#ff7f50'],
  ['cornflowerblue',      '#6495ed'],
  ['cornsilk',            '#fff8dc'],
  ['crimson',             '#dc143c'],
  ['cyan',                '#00ffff'],
  ['darkblue',            '#00008b'],
  ['darkcyan',            '#008b8b'],
  ['darkgoldenrod',       '#b8860b'],
  ['darkgray',            '#a9a9a9'],
  ['darkgreen',           '#006400'],
  ['darkgrey',            '#a9a9a9'],
  ['darkkhaki',           '#bdb76b'],
  ['darkmagenta',         '#8b008b'],
  ['darkolivegreen',      '#556b2f'],
  ['darkorange',          '#ff8c00'],
  ['darkorchid',          '#9932cc'],
  ['darkred',             '#8b0000'],
  ['darksalmon',          '#e9967a'],
  ['darkseagreen',        '#8fbc8f'],
  ['darkslateblue',       '#483d8b'],
  ['darkslategray',       '#2f4f4f'],
  ['darkslategrey',       '#2f4f4f'],
  ['darkturquoise',       '#00ced1'],
  ['darkviolet',          '#9400d3'],
  ['deeppink',            '#ff1493'],
  ['deepskyblue',         '#00bfff'],
  ['dimgray',             '#696969'],
  ['dimgrey',             '#696969'],
  ['dodgerblue',          '#1e90ff'],
  ['firebrick',           '#b22222'],
  ['floralwhite',         '#fffaf0'],
  ['forestgreen',         '#228b22'],
  ['fuchsia',             '#ff00ff'],
  ['gainsboro',           '#dcdcdc'],
  ['ghostwhite',          '#f8f8ff'],
  ['gold',                '#ffd700'],
  ['goldenrod',           '#daa520'],
  ['gray',                '#808080'],
  ['green',               '#008000'],
  ['greenyellow',         '#adff2f'],
  ['grey',                '#808080'],
  ['honeydew',            '#f0fff0'],
  ['hotpink',             '#ff69b4'],
  ['indianred',           '#cd5c5c'],
  ['indigo',              '#4b0082'],
  ['ivory',               '#fffff0'],
  ['khaki',               '#f0e68c'],
  ['lavender',            '#e6e6fa'],
  ['lavenderblush',       '#fff0f5'],
  ['lawngreen',           '#7cfc00'],
  ['lemonchiffon',        '#fffacd'],
  ['lightblue',           '#add8e6'],
  ['lightcoral',          '#f08080'],
  ['lightcyan',           '#e0ffff'],
  ['lightgoldenrodyellow','#fafad2'],
  ['lightgray',           '#d3d3d3'],
  ['lightgreen',          '#90ee90'],
  ['lightgrey',           '#d3d3d3'],
  ['lightpink',           '#ffb6c1'],
  ['lightsalmon',         '#ffa07a'],
  ['lightseagreen',       '#20b2aa'],
  ['lightskyblue',        '#87cefa'],
  ['lightslategray',      '#778899'],
  ['lightslategrey',      '#778899'],
  ['lightsteelblue',      '#b0c4de'],
  ['lightyellow',         '#ffffe0'],
  ['lime',                '#00ff00'],
  ['limegreen',           '#32cd32'],
  ['linen',               '#faf0e6'],
  ['magenta',             '#ff00ff'],
  ['maroon',              '#800000'],
  ['mediumaquamarine',    '#66cdaa'],
  ['mediumblue',          '#0000cd'],
  ['mediumorchid',        '#ba55d3'],
  ['mediumpurple',        '#9370db'],
  ['mediumseagreen',      '#3cb371'],
  ['mediumslateblue',     '#7b68ee'],
  ['mediumspringgreen',   '#00fa9a'],
  ['mediumturquoise',     '#48d1cc'],
  ['mediumvioletred',     '#c71585'],
  ['midnightblue',        '#191970'],
  ['mintcream',           '#f5fffa'],
  ['mistyrose',           '#ffe4e1'],
  ['moccasin',            '#ffe4b5'],
  ['navajowhite',         '#ffdead'],
  ['navy',                '#000080'],
  ['oldlace',             '#fdf5e6'],
  ['olive',               '#808000'],
  ['olivedrab',           '#6b8e23'],
  ['orange',              '#ffa500'],
  ['orangered',           '#ff4500'],
  ['orchid',              '#da70d6'],
  ['palegoldenrod',       '#eee8aa'],
  ['palegreen',           '#98fb98'],
  ['paleturquoise',       '#afeeee'],
  ['palevioletred',       '#db7093'],
  ['papayawhip',          '#ffefd5'],
  ['peachpuff',           '#ffdab9'],
  ['peru',                '#cd853f'],
  ['pink',                '#ffc0cb'],
  ['plum',                '#dda0dd'],
  ['powderblue',          '#b0e0e6'],
  ['purple',              '#800080'],
  ['rebeccapurple',       '#663399'],
  ['red',                 '#ff0000'],
  ['rosybrown',           '#bc8f8f'],
  ['royalblue',           '#4169e1'],
  ['saddlebrown',         '#8b4513'],
  ['salmon',              '#fa8072'],
  ['sandybrown',          '#f4a460'],
  ['seagreen',            '#2e8b57'],
  ['seashell',            '#fff5ee'],
  ['sienna',              '#a0522d'],
  ['silver',              '#c0c0c0'],
  ['skyblue',             '#87ceeb'],
  ['slateblue',           '#6a5acd'],
  ['slategray',           '#708090'],
  ['slategrey',           '#708090'],
  ['snow',                '#fffafa'],
  ['springgreen',         '#00ff7f'],
  ['steelblue',           '#4682b4'],
  ['tan',                 '#d2b48c'],
  ['teal',                '#008080'],
  ['thistle',             '#d8bfd8'],
  ['tomato',              '#ff6347'],
  ['turquoise',           '#40e0d0'],
  ['violet',              '#ee82ee'],
  ['wheat',               '#f5deb3'],
  ['white',               '#ffffff'],
  ['whitesmoke',          '#f5f5f5'],
  ['yellow',              '#ffff00'],
  ['yellowgreen',         '#9acd32'],
];

const PANTONE: ReadonlyArray<[string, string]> = [
  ['Pantone Yellow C',       '#fedd00'],
  ['Pantone Red 032 C',      '#ef3340'],
  ['Pantone Blue 072 C',     '#10069f'],
  ['Pantone Black C',        '#2d2926'],
  ['Pantone Process Blue C', '#0085ca'],
  ['Pantone Pink C',         '#d62598'],
  ['Pantone Reflex Blue C',  '#001489'],
  ['Pantone Rhodamine Red C','#e10098'],
  ['Pantone Rubine Red C',   '#ce0058'],
  ['Pantone Warm Red C',     '#f9423a'],
  ['Pantone Orange 021 C',   '#fe5000'],
  ['Pantone Violet C',       '#440099'],
  ['Pantone Purple C',       '#bb29bb'],
  ['Pantone Green C',        '#00ab84'],

  ['Pantone 100 C',  '#f6eb61'],
  ['Pantone 101 C',  '#f7ea48'],
  ['Pantone 109 C',  '#ffd100'],
  ['Pantone 116 C',  '#ffcd00'],
  ['Pantone 123 C',  '#ffc72c'],
  ['Pantone 137 C',  '#ffa300'],
  ['Pantone 144 C',  '#ed8b00'],
  ['Pantone 151 C',  '#ff8200'],
  ['Pantone 158 C',  '#e87722'],
  ['Pantone 165 C',  '#ff671f'],
  ['Pantone 172 C',  '#fa4616'],
  ['Pantone 179 C',  '#e03c31'],
  ['Pantone 185 C',  '#e4002b'],
  ['Pantone 186 C',  '#c8102e'],
  ['Pantone 187 C',  '#a6192e'],
  ['Pantone 199 C',  '#d50032'],
  ['Pantone 200 C',  '#ba0c2f'],
  ['Pantone 201 C',  '#9d2235'],
  ['Pantone 202 C',  '#862633'],
  ['Pantone 206 C',  '#ce0037'],
  ['Pantone 213 C',  '#e31c79'],
  ['Pantone 219 C',  '#da1884'],
  ['Pantone 226 C',  '#d0006f'],
  ['Pantone 233 C',  '#c6007e'],
  ['Pantone 254 C',  '#981d97'],
  ['Pantone 266 C',  '#753bbd'],
  ['Pantone 268 C',  '#582c83'],
  ['Pantone 286 C',  '#0033a0'],
  ['Pantone 287 C',  '#003087'],
  ['Pantone 288 C',  '#002d72'],
  ['Pantone 293 C',  '#003da5'],
  ['Pantone 294 C',  '#002f6c'],
  ['Pantone 300 C',  '#005eb8'],
  ['Pantone 301 C',  '#004b87'],
  ['Pantone 306 C',  '#00b5e2'],
  ['Pantone 312 C',  '#00a9ce'],
  ['Pantone 313 C',  '#0092bc'],
  ['Pantone 320 C',  '#009ca6'],
  ['Pantone 326 C',  '#00b2a9'],
  ['Pantone 335 C',  '#007b5f'],
  ['Pantone 348 C',  '#00843d'],
  ['Pantone 354 C',  '#00b140'],
  ['Pantone 355 C',  '#009639'],
  ['Pantone 356 C',  '#007a33'],
  ['Pantone 362 C',  '#509e2f'],
  ['Pantone 368 C',  '#78be20'],
  ['Pantone 376 C',  '#84bd00'],
  ['Pantone 382 C',  '#c4d600'],
  ['Pantone 389 C',  '#d0df00'],
  ['Pantone 396 C',  '#e1e000'],
  ['Pantone 425 C',  '#54585a'],
  ['Pantone 430 C',  '#7c878e'],
  ['Pantone 432 C',  '#333f48'],
  ['Pantone 433 C',  '#1d252d'],
  ['Pantone 444 C',  '#717c7d'],
  ['Pantone 448 C',  '#4a412a'],
  ['Pantone 469 C',  '#693f23'],
  ['Pantone 484 C',  '#9a3324'],
  ['Pantone 485 C',  '#da291c'],
  ['Pantone 540 C',  '#003057'],
  ['Pantone 660 C',  '#407ec9'],
  ['Pantone 661 C',  '#003594'],
  ['Pantone 7406 C', '#f1c400'],
  ['Pantone 7409 C', '#f0b323'],
  ['Pantone 7548 C', '#ffc600'],
  ['Pantone 7686 C', '#1d4f91'],
  ['Pantone 7687 C', '#1d428a'],

  ['Pantone Cool Gray 1 C',  '#d9d9d6'],
  ['Pantone Cool Gray 2 C',  '#d0d0ce'],
  ['Pantone Cool Gray 3 C',  '#c8c9c7'],
  ['Pantone Cool Gray 4 C',  '#bbbcbc'],
  ['Pantone Cool Gray 5 C',  '#b1b3b3'],
  ['Pantone Cool Gray 6 C',  '#a7a8aa'],
  ['Pantone Cool Gray 7 C',  '#97999b'],
  ['Pantone Cool Gray 8 C',  '#888b8d'],
  ['Pantone Cool Gray 9 C',  '#75787b'],
  ['Pantone Cool Gray 10 C', '#63666a'],
  ['Pantone Cool Gray 11 C', '#53565a'],
  ['Pantone Warm Gray 1 C',  '#d7d2cb'],
  ['Pantone Warm Gray 4 C',  '#b6ada5'],
  ['Pantone Warm Gray 7 C',  '#968c83'],
  ['Pantone Warm Gray 11 C', '#6e6259'],
];

export const NAMED_COLORS: NamedEntry[] = [
  ...CSS_COLORS.map(([name, hex]): NamedEntry => ({ name, hex, system: 'css' })),
  ...PANTONE.map(([name, hex]): NamedEntry => ({ name, hex, system: 'pantone' })),
];

let ral: Promise<NamedEntry[]> | undefined;

export function loadRal(): Promise<NamedEntry[]> {
  return (ral ??= import('./ral').then((m) => m.RAL_COLORS));
}

function pantoneKey(s: string): string {
  let t = s.toLowerCase().trim();
  if (t.startsWith('pantone')) t = t.slice('pantone'.length).trim();
  t = t.replace(/\s+/g, '');
  if (/[0-9][cu]$/.test(t)) t = t.slice(0, -1);
  return t;
}

const NO_MATCH = 99;

function rankOf(c: NamedEntry, q: string, compact: string, qPantone: string): number {
  const name = c.name.toLowerCase();
  const [code, ask] =
    c.system === 'pantone'
      ? [pantoneKey(c.name), qPantone]
      : c.system === 'ral'
        ? [name.slice(4), compact.replace(/^ral/, '')]
        : [name, compact];
  let rank = NO_MATCH;
  if (name === q || code === ask) rank = 0;
  else if (name.startsWith(q) || code.startsWith(ask)) rank = 1;
  else if (name.includes(q) || code.includes(ask)) rank = 2;

  const desc = c.desc?.toLowerCase() ?? '';
  if (desc === q || c.zh === q) rank = Math.min(rank, 1);
  else if (desc.startsWith(q) || c.zh?.startsWith(q)) rank = Math.min(rank, 2);
  else if (desc.includes(q) || c.zh?.includes(q)) rank = Math.min(rank, 3);
  return rank;
}

export function searchNamedColors(query: string, limit = 20, colors: NamedEntry[] = NAMED_COLORS): NamedEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const compact = q.replace(/\s+/g, '');
  const qPantone = pantoneKey(query);

  const hits: { color: NamedEntry; rank: number; idx: number }[] = [];
  colors.forEach((color, idx) => {
    const rank = rankOf(color, q, compact, qPantone);
    if (rank < NO_MATCH) hits.push({ color, rank, idx });
  });
  hits.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
  return hits.slice(0, limit).map((h) => h.color);
}

const labs = new WeakMap<NamedEntry[], Float32Array>();

function labsOf(colors: NamedEntry[]): Float32Array {
  let buf = labs.get(colors);
  if (!buf) {
    buf = new Float32Array(colors.length * 3);
    for (let i = 0; i < colors.length; i++) {
      const lab = rgbToLab(hexToRgb(colors[i].hex));
      buf[i * 3] = lab.l;
      buf[i * 3 + 1] = lab.a;
      buf[i * 3 + 2] = lab.b;
    }
    labs.set(colors, buf);
  }
  return buf;
}

export function nearestNamedColor(
  target: { r: number; g: number; b: number },
  colors: NamedEntry[] = NAMED_COLORS,
): NamedEntry | null {
  if (colors.length === 0) return null;

  // takes 0..1 or 0..255
  const max = Math.max(target.r, target.g, target.b);
  const rgb: RGB =
    max > 1.0001
      ? { r: target.r / 255, g: target.g / 255, b: target.b / 255 }
      : { r: target.r, g: target.g, b: target.b };

  const lab = rgbToLab(rgb);
  const known = labsOf(colors);
  let bestIdx = 0;
  let bestD = Infinity;
  for (let i = 0; i < colors.length; i++) {
    const d = deltaE2000(lab, { l: known[i * 3], a: known[i * 3 + 1], b: known[i * 3 + 2] });
    if (d < bestD) {
      bestD = d;
      bestIdx = i;
    }
  }
  return colors[bestIdx];
}
