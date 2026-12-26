// Studio reads model_settings.config on Open, not on Import (Plater.cpp)

import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate';
import type { Filament, Layer } from '../color/mixing';
import type { Material } from '../slicer';
import { plateLayout, primeTower, projectConfig, type Printer, type ProjectSetup } from './bambuProject';
import { makeCylinder, type Mesh } from './geometry';
import {
  capThickness,
  extruderFor,
  fallbackPlan,
  printedColumn,
  type PrintPlan,
} from './printPlan';

export interface ExportOptions {
  layers: Layer[];
  filaments: Map<string, Filament>;
  amsSlots: (string | null)[];
  baseFilamentId: string | null;
  diameter?: number;
  shape?: 'cylinder';
  name?: string;
  printFlipped?: boolean;
  addWhiteTop?: boolean;
  whiteTopThickness?: number;
  plan?: PrintPlan;
  printer?: Printer | null;
  material?: Material;
}

export type XmlWrite = (s: string) => void;

export interface PackagePart {
  name: string;
  label: string;
  extruder: number;
  subtype?: 'normal_part' | 'modifier_part';
  vertices: (write: XmlWrite) => void;
  triangles: (write: XmlWrite) => void;
}

export interface PackageOptions {
  thumbnailPng?: Uint8Array;
  objectSettings?: Record<string, string>;
  project?: ProjectSetup | null;
}

const NAMESPACE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const PRODUCTION_NS = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
// a big image overflows a single string
const CHUNK_CHARS = 1 << 20;
// fflate writes it in local time
const ZIP_MTIME = new Date(2000, 0, 1);

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
  <Default Extension="config" ContentType="application/vnd.ms-package.3dmanufacturing-config+xml" />
  <Default Extension="png" ContentType="image/png" />
</Types>`;

export function buildThreeMf(opts: ExportOptions): Uint8Array {
  const radius = (opts.diameter ?? 40) / 2;
  const capMm = capThickness(opts);
  const plan = opts.plan ?? fallbackPlan([{ layers: opts.layers, cells: 1 }], opts);
  const bands = printedColumn(opts.layers, {
    baseFilamentId: opts.baseFilamentId,
    printFlipped: opts.printFlipped,
    capFilamentId: capMm > 0 ? plan.capFilamentId : null,
    capMm,
  });
  const parts = bands.map((b, i) => {
    const name = opts.filaments.get(b.filamentId)?.name ?? b.filamentId;
    const cap = b.role === 'cap';
    return meshPart(
      cap ? 'White_Top' : `Layer_${i + 1}`,
      cap ? `WhiteTop ${name}` : `L${i + 1} ${name}`,
      extruderFor(plan, b.filamentId),
      makeCylinder(radius, b.zLow, b.zHigh, 64),
    );
  });
  const project = opts.printer && {
    printer: opts.printer,
    material: opts.material,
    filaments: slotFilaments(opts.amsSlots, opts.filaments),
    footprint: { x0: -radius, x1: radius, y0: -radius, y1: radius },
  };
  return writeBambu3mf(opts.name ?? 'ChromaStack3D Swatch', parts, plan, { project });
}

export function slotFilaments(
  amsSlots: (string | null)[],
  filaments: Map<string, Filament>,
): (Filament | null)[] {
  return amsSlots.map((id) => (id ? (filaments.get(id) ?? null) : null));
}

export function writeBambu3mf(
  title: string,
  parts: PackagePart[],
  plan: PrintPlan,
  { thumbnailPng, objectSettings, project }: PackageOptions = {},
): Uint8Array {
  if (parts.length === 0) throw new Error('3MF export: nothing to print');
  const thumb = thumbnailPng && thumbnailPng.length > 0 ? thumbnailPng : null;
  const layout = project && placeOnPlate(project, parts, plan);
  const chunks: Uint8Array[] = [];
  const zip = new Zip((err, chunk) => {
    if (err) throw err;
    chunks.push(chunk);
  });
  addEntry(zip, '[Content_Types].xml', (w) => w(CONTENT_TYPES));
  addEntry(zip, '_rels/.rels', (w) => w(relsXml(!!thumb)));
  addEntry(zip, '3D/3dmodel.model', (w) => writeModel(w, title, parts, layout?.move));
  addEntry(zip, 'Metadata/model_settings.config', (w) =>
    w(modelSettingsXml(title, parts, plan, objectSettings)),
  );
  if (project && layout) {
    addEntry(zip, 'Metadata/project_settings.config', (w) =>
      w(projectConfig(project, plan.layerHeight, layout.tower, plan.nozzle)),
    );
  }
  if (thumb) {
    const png = new ZipPassThrough('Metadata/plate_1.png');
    png.mtime = ZIP_MTIME;
    zip.add(png);
    png.push(thumb, true);
  }
  zip.end();
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

function placeOnPlate(project: ProjectSetup, parts: PackagePart[], plan: PrintPlan) {
  const tower = primeTower(project.printer, project.filaments, {
    filaments: new Set(parts.map((p) => p.extruder)).size,
    layerHeight: plan.layerHeight,
    height: plan.maxHeight,
  });
  return plateLayout(project.printer, project.footprint, tower);
}

function addEntry(zip: Zip, name: string, fill: (write: XmlWrite) => void) {
  // Level 6 is 7x slower for 1% less
  const file = new ZipDeflate(name, { level: 3 });
  file.mtime = ZIP_MTIME; // add() writes the header, so set it first
  zip.add(file);
  let buf = '';
  fill((s) => {
    buf += s;
    if (buf.length >= CHUNK_CHARS) {
      file.push(strToU8(buf));
      buf = '';
    }
  });
  file.push(strToU8(buf), true);
}

function writeModel(write: XmlWrite, title: string, parts: PackagePart[], move?: [number, number]) {
  // Studio skips project settings in files that aren't its own
  const app = move ? 'BambuStudio-02.00.00.00' : 'ChromaStack3D';
  const at = move ? ` transform="1 0 0 0 1 0 0 0 1 ${fmt(move[0])} ${fmt(move[1])} 0"` : '';
  write(`<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US"
       xmlns="${NAMESPACE}"
       xmlns:p="${PRODUCTION_NS}">
  <metadata name="Application">${app}</metadata>
  <metadata name="Title">${escapeXml(title)}</metadata>
  <resources>
`);
  parts.forEach((p, i) => {
    write(`    <object id="${i + 2}" type="model">
      <metadata name="name" value="${escapeXml(p.name)}"/>
      <mesh>
        <vertices>`);
    p.vertices(write);
    write('</vertices>\n        <triangles>');
    p.triangles(write);
    write('</triangles>\n      </mesh>\n    </object>\n');
  });
  const components = parts
    .map((_, i) => `        <component objectid="${i + 2}" transform="1 0 0 0 1 0 0 0 1 0 0 0" />`)
    .join('\n');
  write(`    <object id="1" type="model">
      <metadata name="name" value="${escapeXml(title)}"/>
      <components>
${components}
      </components>
    </object>
  </resources>
  <build>
    <item objectid="1"${at} printable="1" />
  </build>
</model>`);
}

function modelSettingsXml(
  title: string,
  parts: PackagePart[],
  plan: PrintPlan,
  objectSettings?: Record<string, string>,
): string {
  const meta = (key: string, value: string) =>
    `<metadata key="${key}" type="string" value="${escapeXml(value)}"/>`;
  const settings: Record<string, string> = {
    name: title,
    extruder: '1',
    layer_height: fmt(plan.layerHeight),
    sparse_infill_density: `${plan.sparseInfillPercent}%`,
  };
  if (plan.sparseInfillPercent === 100) {
    // the stock grid leaves ~23% open at 100%
    settings.sparse_infill_pattern = 'zig-zag';
    settings.wall_generator = 'arachne';
    settings.wall_loops = '1';
    settings.min_bead_width = '65%';
  }
  const objectXml = Object.entries({ ...settings, ...objectSettings }).map(
    ([key, value]) => `    ${meta(key, value)}`,
  );
  const partXml = parts.map(
    (p, i) => `    <part id="${i + 2}" subtype="${p.subtype ?? 'normal_part'}">
      ${meta('name', p.label)}
      ${meta('extruder', String(p.extruder))}
    </part>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<config>
  <object id="1">
${objectXml.join('\n')}
${partXml.join('\n')}
  </object>
</config>`;
}

function relsXml(withThumb: boolean): string {
  const thumb = withThumb
    ? '\n  <Relationship Target="/Metadata/plate_1.png" Id="rel-2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" />'
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />${thumb}
</Relationships>`;
}

function meshPart(name: string, label: string, extruder: number, mesh: Mesh): PackagePart {
  const v = mesh.vertices;
  const t = mesh.triangles;
  return {
    name,
    label,
    extruder,
    vertices: (write) => {
      for (let i = 0; i < v.length; i += 3) {
        write(`<vertex x="${fmt(v[i])}" y="${fmt(v[i + 1])}" z="${fmt(v[i + 2])}"/>`);
      }
    },
    triangles: (write) => {
      for (let i = 0; i < t.length; i += 3) {
        write(`<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>`);
      }
    },
  };
}

export function fmt(n: number, decimals = 4): string {
  const s = n.toFixed(decimals);
  return s.replace(/\.?0+$/, '') || '0';
}

function escapeXml(s: string): string {
  return s
    .replace(/[^\t\n\r\x20-\ufffd]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
