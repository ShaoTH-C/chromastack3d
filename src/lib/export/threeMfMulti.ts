import type { HeightMap } from '../image/contract';
import type { Filament } from '../color/mixing';
import type { Material } from '../slicer';
import {
  capThickness,
  extruderFor,
  fallbackPlan,
  printedColumn,
  stacksFromHeightMap,
  type PrintPlan,
} from './printPlan';
import { cellRects } from './rects';
import { samePlace, triangulate } from './shapeMesh';
import { shapesOf, traceOutlines, type Shapes } from '../image/outlines';
import type { Printer } from './bambuProject';
import { fmt, slotFilaments, writeBambu3mf, type PackagePart, type XmlWrite } from './threeMf';

export interface MultiExportOptions {
  heightMap: HeightMap;
  filaments: Map<string, Filament>;
  amsSlots: (string | null)[];
  baseFilamentId: string | null;
  name?: string;
  thumbnailPng?: Uint8Array;
  printFlipped?: boolean;
  addWhiteTop?: boolean;
  whiteTopThickness?: number;
  plan?: PrintPlan;
  printer?: Printer | null;
  material?: Material;
}

const BOX_TRIS = [
  0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
  1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
];

export function buildMultiRegion3Mf(
  opts: MultiExportOptions,
  onProgress?: (fraction: number) => void,
): Uint8Array {
  const hm = opts.heightMap;
  const { width: W, height: H, pixelToBin, alphaMask } = hm;
  const printFlipped = opts.printFlipped ?? false;
  const capMm = capThickness(opts);
  const plan = opts.plan ?? fallbackPlan(stacksFromHeightMap(hm), opts);
  const capFilamentId = capMm > 0 ? plan.capFilamentId : null;

  const partFilament: string[] = [];
  const partIsCap: boolean[] = [];
  const partOf = new Map<string, number>();
  const bandPart: number[] = [];
  const bandLow: number[] = [];
  const bandHigh: number[] = [];
  const bandOf = new Map<string, number>();
  const columns: Int32Array[] = [];
  const used = new Uint8Array(65536);
  for (let i = 0; i < W * H; i++) if (!alphaMask || alphaMask[i]) used[pixelToBin[i]] = 1;
  used.forEach((u, bin) => {
    if (!u) return;
    const bands = printedColumn(hm.binRecipes.get(`bin_${bin}`)?.layers ?? [], {
      baseFilamentId: opts.baseFilamentId,
      printFlipped,
      capFilamentId,
      capMm,
    });
    columns[bin] = Int32Array.from(bands, (b) => {
      const isCap = b.role === 'cap';
      const pk = (isCap ? 'cap:' : 'fil:') + b.filamentId;
      let part = partOf.get(pk);
      if (part === undefined) {
        part = partFilament.length;
        partOf.set(pk, part);
        partFilament.push(b.filamentId);
        partIsCap.push(isCap);
      }
      const bk = `${part}|${b.zLow}|${b.zHigh}`;
      let band = bandOf.get(bk);
      if (band === undefined) {
        band = bandPart.length;
        bandOf.set(bk, band);
        bandPart.push(part);
        bandLow.push(b.zLow);
        bandHigh.push(b.zHigh);
      }
      return band;
    });
  });

  // Flipping before tracing changes which corners survive simplification.
  const outlines = traceOutlines(W, H, pixelToBin, alphaMask, hm.edgeShift);

  const meshes: PartMesh[] = partFilament.map(() => ({ x: [], y: [], z: [], tris: [] }));
  const inside = new Uint8Array(columns.length);
  for (let band = 0; band < bandPart.length; band++) {
    columns.forEach((col, bin) => {
      inside[bin] = col.includes(band) ? 1 : 0;
    });
    const mesh = meshes[bandPart[band]];
    const vertices = mesh.x.length;
    const triangles = mesh.tris.length;
    const shapes = shapesOf(outlines, inside);
    let whole = true;
    for (let s = 0; whole && s + 1 < shapes.shapeStart.length; s++) {
      const tris = triangulate(shapes, s);
      if (tris) addPrism(mesh, shapes, s, tris, band);
      else whole = false;
    }
    if (whole) continue;
    mesh.x.length = mesh.y.length = mesh.z.length = vertices;
    mesh.tris.length = triangles;
    const rects = cellRects(W, H, pixelToBin.map((bin, i) => ((!alphaMask || alphaMask[i]) && inside[bin] ? 1 : 0)));
    for (let r = 0; r < rects.length; r += 5) addBox(mesh, rects[r], rects[r + 1], rects[r + 2], rects[r + 3], band);
  }

  const dx = hm.physicalWidth > 0 ? hm.physicalWidth / W : 1;
  const dy = hm.physicalHeight > 0 ? hm.physicalHeight / H : 1;
  // outline points sit on 1/32 of a cell
  const xs: string[] = [];
  const ys: string[] = [];
  const xText = (x: number) => (xs[x * 32] ??= fmt(x * dx, 6));
  const yText = (y: number) => (ys[y * 32] ??= fmt((printFlipped ? y : H - y) * dy, 6));
  const second = printFlipped ? 1 : 2;
  const third = printFlipped ? 2 : 1;
  const zs = bandLow.flatMap((z, band) => [fmt(z), fmt(bandHigh[band])]);

  const total = meshes.reduce((n, m) => n + m.x.length + m.tris.length / 3, 0);
  let written = 0;
  const report = (items: number) => {
    written += items;
    onProgress?.(written / total);
  };
  const parts: (PackagePart & { cap: boolean })[] = partFilament.map((id, p) => {
    const name = opts.filaments.get(id)?.name ?? id;
    const cap = partIsCap[p];
    const { x, y, z, tris } = meshes[p];
    return {
      cap,
      name: cap ? `Part_${name}_WhiteTop` : `Part_${name}`,
      label: cap ? `${name} (WhiteTop)` : name,
      extruder: extruderFor(plan, id),
      vertices: (write: XmlWrite) => {
        for (let i = 0; i < x.length; i += CHUNK) {
          const end = Math.min(x.length, i + CHUNK);
          let s = '';
          for (let k = i; k < end; k++) s += `<vertex x="${xText(x[k])}" y="${yText(y[k])}" z="${zs[z[k]]}"/>`;
          write(s);
          report(end - i);
        }
      },
      triangles: (write: XmlWrite) => {
        for (let i = 0; i < tris.length; i += 3 * CHUNK) {
          const end = Math.min(tris.length, i + 3 * CHUNK);
          let s = '';
          for (let k = i; k < end; k += 3) s += `<triangle v1="${tris[k]}" v2="${tris[k + second]}" v3="${tris[k + third]}"/>`;
          write(s);
          report((end - i) / 3);
        }
      },
    };
  });
  const printed = parts.filter((_, p) => meshes[p].tris.length > 0);
  printed.sort((a, b) => a.extruder - b.extruder || Number(a.cap) - Number(b.cap));
  return writeBambu3mf(opts.name ?? 'ChromaStack3D Heightmap', printed, plan, {
    thumbnailPng: opts.thumbnailPng,
    project: opts.printer && {
      printer: opts.printer,
      material: opts.material,
      filaments: slotFilaments(opts.amsSlots, opts.filaments),
      footprint: { x0: 0, x1: W * dx, y0: 0, y1: H * dy },
    },
  });
}

interface PartMesh {
  x: number[];
  y: number[];
  z: number[];
  tris: number[];
}

const CHUNK = 4096;

// rings run with the shape on their right, seen from above
function addPrism(mesh: PartMesh, s: Shapes, shape: number, tris: number[], band: number) {
  const r0 = s.shapeStart[shape];
  const r1 = s.shapeStart[shape + 1];
  const first = s.ringStart[r0];
  const base = mesh.x.length;
  for (let p = first; p < s.ringStart[r1]; p++) {
    mesh.x.push(s.points[p * 2], s.points[p * 2]);
    mesh.y.push(s.points[p * 2 + 1], s.points[p * 2 + 1]);
    mesh.z.push(band * 2, band * 2 + 1);
  }
  const same = samePlace(s, shape);
  const low = (p: number) => base + (same[p - first] - first) * 2;
  for (let t = 0; t < tris.length; t += 3) {
    const a = low(tris[t]), b = low(tris[t + 1]), c = low(tris[t + 2]);
    mesh.tris.push(a, b, c, a + 1, c + 1, b + 1);
  }
  for (let r = r0; r < r1; r++) {
    const end = s.ringStart[r + 1];
    for (let i = s.ringStart[r], j = end - 1; i < end; j = i++) {
      const a = low(j), b = low(i);
      if (a !== b) mesh.tris.push(b, a, a + 1, b, a + 1, b + 1);
    }
  }
}

function addBox(mesh: PartMesh, x0: number, x1: number, y0: number, y1: number, band: number) {
  const base = mesh.x.length;
  for (const top of [0, 1]) {
    mesh.x.push(x0, x1, x1, x0);
    mesh.y.push(y0, y0, y1, y1);
    mesh.z.push(band * 2 + top, band * 2 + top, band * 2 + top, band * 2 + top);
  }
  for (const v of BOX_TRIS) mesh.tris.push(base + v);
}
