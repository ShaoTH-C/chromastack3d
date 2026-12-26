import type { EdgeShift } from './contract';
import { shapesOf, traceOutlines, type Outlines } from './outlines';

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface Grid {
  width: number;
  height: number;
  pixelToBin: Uint16Array;
  alphaMask?: Uint8Array;
  edgeShift?: EdgeShift;
}

const traced = new WeakMap<Uint16Array, Outlines>();

export function outlinesFor(q: Grid): Outlines {
  let o = traced.get(q.pixelToBin);
  if (!o) {
    o = traceOutlines(q.width, q.height, q.pixelToBin, q.alphaMask, q.edgeShift);
    traced.set(q.pixelToBin, o);
  }
  return o;
}

export function binPaths(o: Outlines, bins: number): Path2D[] {
  const inside = new Uint8Array(bins);
  return Array.from(inside, (_, bin) => {
    inside.fill(0);
    inside[bin] = 1;
    const s = shapesOf(o, inside);
    const path = new Path2D();
    for (let r = 0; r + 1 < s.ringStart.length; r++) {
      const a = s.ringStart[r];
      path.moveTo(s.points[a * 2], s.points[a * 2 + 1]);
      for (let p = a + 1; p < s.ringStart[r + 1]; p++) path.lineTo(s.points[p * 2], s.points[p * 2 + 1]);
      path.closePath();
    }
    return path;
  });
}

export function fillBins(ctx: Context, paths: Path2D[], rgba: ArrayLike<number>, o: Outlines, w: number, h: number) {
  ctx.save();
  ctx.scale(w / o.width, h / o.height);
  ctx.lineJoin = 'round';
  // one pixel
  ctx.lineWidth = Math.hypot(o.width / w, o.height / h) / Math.SQRT2;
  // strokes first, or antialiasing leaves hairlines between neighbours
  for (const stroke of [true, false]) {
    paths.forEach((path, bin) => {
      if (!rgba[bin * 4 + 3]) return;
      const color = `rgb(${rgba[bin * 4]},${rgba[bin * 4 + 1]},${rgba[bin * 4 + 2]})`;
      if (stroke) {
        ctx.strokeStyle = color;
        ctx.stroke(path);
      } else {
        ctx.fillStyle = color;
        ctx.fill(path, 'evenodd');
      }
    });
  }
  ctx.restore();
}
