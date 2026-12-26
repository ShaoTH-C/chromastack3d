const PROLOG = /^(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\]\s*)?>)*/i;
const ROOT = /^<((?:[\w.-]+:)?svg)((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/;
const ATTR = /\s+([^\s=]+)\s*=\s*("[^"]*"|'[^']*')/g;
const LENGTH = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i;
const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

const UNIT_PX: Record<string, number> = {
  '': 1,
  px: 1,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  em: 16,
  rem: 16,
  ex: 8,
};

export function sizeSvgRoot(
  svg: string,
  max: number,
): { svg: string; width: number; height: number } | null {
  const start = PROLOG.exec(svg)?.[0].length ?? 0;
  const root = ROOT.exec(svg.slice(start));
  if (!root) return null;
  const [tag, name, attrs, slash] = root;

  const found: { width?: string; height?: string; viewBox?: string } = {};
  const rest = attrs.replace(ATTR, (attr, key: string, quoted: string) => {
    if (key !== 'width' && key !== 'height' && key !== 'viewBox') return attr;
    found[key] = quoted.slice(1, -1);
    return '';
  });
  const box = parseViewBox(found.viewBox);
  const [w, h] = naturalSize(toPx(found.width), toPx(found.height), box);
  const s = max / Math.max(w, h);
  const width = Math.max(1, Math.round(w * s));
  const height = Math.max(1, Math.round(h * s));
  const viewBox = (box ?? [0, 0, w, h]).join(' ');
  // SVG copied out of a web page has no namespaces, an image file needs them
  const has = (ns: string) => new RegExp(`\\s${ns}\\s*=`).test(attrs);
  const svgNs = name === 'svg' && !has('xmlns') ? ` xmlns="${SVG_NS}"` : '';
  const xlinkNs = svg.includes('xlink:') && !has('xmlns:xlink') ? ` xmlns:xlink="${XLINK_NS}"` : '';
  const open = `<${name}${rest} width="${width}" height="${height}" viewBox="${viewBox}"${svgNs}${xlinkNs}${slash}>`;
  return { svg: svg.slice(0, start) + open + svg.slice(start + tag.length), width, height };
}

function toPx(length = ''): number | null {
  const m = LENGTH.exec(length);
  const px = m ? parseFloat(m[1]) * UNIT_PX[m[2].toLowerCase()] : 0;
  return px > 0 ? px : null;
}

function parseViewBox(value = ''): number[] | null {
  const v = value.trim().split(/[\s,]+/).map(Number);
  return v.length === 4 && v.every(Number.isFinite) && v[2] > 0 && v[3] > 0 ? v : null;
}

function naturalSize(w: number | null, h: number | null, box: number[] | null): [number, number] {
  if (w && h) return [w, h];
  // CSS default size for replaced elements
  if (!box) return [w ?? 300, h ?? 150];
  const ratio = box[2] / box[3];
  if (w) return [w, w / ratio];
  if (h) return [h * ratio, h];
  return [box[2], box[3]];
}
