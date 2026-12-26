import { EDGE_SHIFT_UNIT, NO_EDGE_SHIFT, type EdgeShift } from './contract';

export const EDGE_TOLERANCE = 0.5;
const FINE_TOLERANCE = 0.08;
const CORNER_RUN = 3;

const REACH = 0.75;
const FINE_REACH = 0.3;
const SNAP = 8;
const FINE_SNAP = 32;
const FIT = new Float64Array(4);
const SOFT_TURN = 0.55;
const CUT_DEPTHS = [0.3, 0.1];
const FINE_CUT_DEPTHS: number[] = [];

const MASKED = -1;
const OUTSIDE = -2;

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

export interface Outlines {
  width: number;
  height: number;
  points: Float32Array;
  arcStart: Int32Array;
  // label on each side walking forward, negative prints nothing
  left: Int32Array;
  right: Int32Array;
  leftPatch: Int32Array;
  rightPatch: Int32Array;
  patchCount: number;
  startNode: Int32Array;
  endNode: Int32Array;
  // by node and direction: arc * 2, + 1 at the arc's end
  nodeArcs: Int32Array;
  sweep: Float64Array;
}

export interface Shapes {
  points: number[];
  ringStart: number[];
  // outline first, then its holes
  shapeStart: number[];
}

export function traceOutlines(
  width: number,
  height: number,
  labels: ArrayLike<number>,
  mask?: ArrayLike<number> | null,
  shift?: EdgeShift | null,
  tolerance = EDGE_TOLERANCE,
): Outlines {
  const W = width;
  const H = height;
  const PW = W + 2;
  const lab = new Int32Array(PW * (H + 2)).fill(OUTSIDE);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      lab[(y + 1) * PW + x + 1] = mask && !mask[i] ? MASKED : labels[i];
    }
  }
  const { patch, patchCount } = patches(lab, PW, H + 2);

  const at = (x: number, y: number) => (y + 1) * PW + x + 1;
  const leftCell = (x: number, y: number, d: number) =>
    d === 0 ? at(x, y - 1) : d === 1 ? at(x, y) : d === 2 ? at(x - 1, y) : at(x - 1, y - 1);
  const rightCell = (x: number, y: number, d: number) =>
    d === 0 ? at(x, y) : d === 1 ? at(x - 1, y) : d === 2 ? at(x - 1, y - 1) : at(x, y - 1);
  const hasEdge = (x: number, y: number, d: number) => lab[leftCell(x, y, d)] !== lab[rightCell(x, y, d)];
  const degree = (x: number, y: number) =>
    Number(hasEdge(x, y, 0)) + Number(hasEdge(x, y, 1)) + Number(hasEdge(x, y, 2)) + Number(hasEdge(x, y, 3));

  const offset = (x: number, y: number, d: number): number => {
    if (!shift) return NaN;
    let v: number;
    if (d === 0 || d === 2) {
      const cx = d === 0 ? x : x - 1;
      if (y < 1 || y >= H) return NaN;
      v = shift[((y - 1) * W + cx) * 2 + 1];
    } else {
      const cy = d === 1 ? y : y - 1;
      if (x < 1 || x >= W) return NaN;
      v = shift[(cy * W + x - 1) * 2];
    }
    return v === NO_EDGE_SHIFT ? NaN : v / EDGE_SHIFT_UNIT;
  };

  const LW = W + 1;
  const nodeAt = new Int32Array(LW * (H + 1)).fill(-1);
  const nodeXY: number[] = [];
  const nodePos: number[] = [];
  for (let y = 0; y <= H; y++) {
    for (let x = 0; x <= W; x++) {
      if (degree(x, y) > 2) {
        nodeAt[y * LW + x] = nodeXY.length / 2;
        nodeXY.push(x, y);
        const at = [0, 0];
        for (const axis of [0, 1]) {
          let sum = 0;
          let n = 0;
          for (const d of axis === 0 ? [1, 3] : [0, 2]) {
            const o = hasEdge(x, y, d) ? offset(x, y, d) : NaN;
            if (o === o) {
              sum += o;
              n++;
            }
          }
          at[axis] = n > 0 ? Math.round((sum / n) * FINE_SNAP) / FINE_SNAP : 0;
        }
        nodePos.push(x + at[0], y + at[1]);
      }
    }
  }
  const nodeArcs = new Int32Array(nodeXY.length * 2).fill(-1);

  const visited = new Uint8Array(2 * LW * (H + 1));
  const edgeId = (x: number, y: number, d: number) =>
    d === 0 ? y * LW + x : d === 2 ? y * LW + x - 1 : LW * (H + 1) + (d === 1 ? y * LW + x : (y - 1) * LW + x);

  let points: number[] = [];
  let arcStart: number[] = [0];
  const starts: number[] = [];
  const left: number[] = [];
  const right: number[] = [];
  const leftPatch: number[] = [];
  const rightPatch: number[] = [];
  const startNode: number[] = [];
  const endNode: number[] = [];
  const sweep: number[] = [];
  const dirs: number[] = [];
  const offs: number[] = [];

  const follow = (x0: number, y0: number, d0: number): [x: number, y: number, area: number] => {
    dirs.length = 0;
    offs.length = 0;
    let x = x0;
    let y = y0;
    let d = d0;
    let area = 0;
    for (;;) {
      visited[edgeId(x, y, d)] = 1;
      dirs.push(d);
      offs.push(offset(x, y, d));
      area += (x * DY[d] - y * DX[d]) / 2;
      x += DX[d];
      y += DY[d];
      if (nodeAt[y * LW + x] >= 0 || (x === x0 && y === y0)) return [x, y, area];
      d = hasEdge(x, y, (d + 3) & 3) ? (d + 3) & 3 : hasEdge(x, y, d) ? d : (d + 1) & 3;
    }
  };

  // plain: 0 with the offsets, 1 without, 2 on the lattice
  const draw = (arc: number, plain: number, out: number[]) => {
    const [x0, y0] = [starts[arc * 3], starts[arc * 3 + 1]];
    const a = startNode[arc];
    const b = endNode[arc];
    const ends = a < 0 ? null : [nodePos[a * 2], nodePos[a * 2 + 1], nodePos[b * 2], nodePos[b * 2 + 1]];
    if (plain === 1) offs.fill(NaN);
    if (plain < 2) straighten(x0, y0, dirs, offs, ends, left[arc] === OUTSIDE || right[arc] === OUTSIDE, tolerance, out);
    else staircase(x0, y0, dirs, ends, out);
  };

  const walk = (x0: number, y0: number, d0: number) => {
    const arc = left.length;
    const l = leftCell(x0, y0, d0);
    const r = rightCell(x0, y0, d0);
    left.push(lab[l]);
    right.push(lab[r]);
    leftPatch.push(patch[l]);
    rightPatch.push(patch[r]);
    starts.push(x0, y0, d0);
    const [x, y, area] = follow(x0, y0, d0);
    const from = nodeAt[y0 * LW + x0];
    const to = nodeAt[y * LW + x];
    startNode.push(from);
    endNode.push(from < 0 ? -1 : to);
    if (from >= 0) {
      nodeArcs[from * 4 + d0] = arc * 2;
      nodeArcs[to * 4 + ((dirs[dirs.length - 1] + 2) & 3)] = arc * 2 + 1;
    }
    sweep.push(area);
    draw(arc, 0, points);
    arcStart.push(points.length / 2);
  };

  for (let n = 0; n < nodeXY.length; n += 2) {
    const x = nodeXY[n];
    const y = nodeXY[n + 1];
    for (let d = 0; d < 4; d++) {
      if (hasEdge(x, y, d) && !visited[edgeId(x, y, d)]) walk(x, y, d);
    }
  }
  for (let y = 0; y <= H; y++) {
    for (let x = 0; x < W; x++) {
      if (hasEdge(x, y, 0) && !visited[edgeId(x, y, 0)]) walk(x, y, 0);
    }
  }

  const plain = new Uint8Array(left.length);
  for (let round = 0; round < 6; round++) {
    const again = crossing(points, arcStart, startNode, W, H, plain);
    if (again.size === 0) break;
    const was = points;
    const old = arcStart;
    points = [];
    arcStart = [0];
    for (let arc = 0; arc < left.length; arc++) {
      if (again.has(arc)) {
        follow(starts[arc * 3], starts[arc * 3 + 1], starts[arc * 3 + 2]);
        draw(arc, ++plain[arc], points);
      } else for (let p = old[arc] * 2; p < old[arc + 1] * 2; p++) points.push(was[p]);
      arcStart.push(points.length / 2);
    }
  }

  return {
    width: W,
    height: H,
    points: Float32Array.from(points),
    arcStart: Int32Array.from(arcStart),
    left: Int32Array.from(left),
    right: Int32Array.from(right),
    leftPatch: Int32Array.from(leftPatch),
    rightPatch: Int32Array.from(rightPatch),
    patchCount,
    startNode: Int32Array.from(startNode),
    endNode: Int32Array.from(endNode),
    nodeArcs,
    sweep: Float64Array.from(sweep),
  };
}

function patches(lab: Int32Array, w: number, h: number): { patch: Int32Array; patchCount: number } {
  const patch = new Int32Array(w * h).fill(-1);
  const stack = new Int32Array(w * h);
  const step = [-1, 1, -w, w];
  let count = 0;
  for (let s = 0; s < w * h; s++) {
    if (patch[s] !== -1 || lab[s] < 0) continue;
    const label = lab[s];
    let sp = 0;
    stack[sp++] = s;
    patch[s] = count;
    while (sp > 0) {
      const p = stack[--sp];
      for (let k = 0; k < 4; k++) {
        const q = p + step[k];
        if (patch[q] === -1 && lab[q] === label) {
          patch[q] = count;
          stack[sp++] = q;
        }
      }
    }
    count++;
  }
  return { patch, patchCount: count };
}

// Through the middle of every unit edge, so a staircase simplifies to one line with
// as much area on either side. Where the offsets are known it runs through those
function straighten(
  x0: number,
  y0: number,
  dirs: number[],
  offs: number[],
  ends: number[] | null,
  frame: boolean,
  coarse: number,
  out: number[],
): void {
  const k = dirs.length;
  const closed = ends === null;
  let known = 0;
  for (let i = 0; i < k; i++) if (offs[i] === offs[i]) known++;
  const fine = !frame && known * 2 >= k;
  const tolerance = fine ? FINE_TOLERANCE : coarse;
  const reach = fine ? FINE_REACH : REACH;
  const grid = fine ? FINE_SNAP : SNAP;
  const snap = (v: number) => Math.round(v * grid) / grid;
  const beside = (i: number, step: number): number => {
    const j = i + step;
    const o = j >= 0 && j < k && dirs[j] === dirs[i] && offs[j] === offs[j] ? offs[j] : offs[i];
    return fine && o === o ? o : 0;
  };
  const run = new Int32Array(k);
  for (let i = 0; i < k; ) {
    let j = i + 1;
    while (j < k && dirs[j] === dirs[i]) j++;
    run.fill(j - i, i, j);
    i = j;
  }
  if (closed && k > 1 && dirs[0] === dirs[k - 1] && run[0] < k) {
    const whole = run[0] + run[k - 1];
    run.fill(whole, 0, run[0]);
    run.fill(whole, k - run[k - 1], k);
  }

  const px: number[] = [];
  const py: number[] = [];
  const fixed: number[] = [];
  let x = x0;
  let y = y0;
  if (ends) {
    px.push(ends[0]);
    py.push(ends[1]);
    fixed.push(1);
  }
  const drawn = (i: number): boolean => {
    const j = i + 1 < k ? i + 1 : closed ? 0 : -1;
    return j >= 0 && dirs[j] !== dirs[i] && (frame || (run[i] >= CORNER_RUN && run[j] >= CORNER_RUN));
  };
  for (let i = 0; i < k; i++) {
    const d = dirs[i];
    const next = i + 1 < k ? dirs[i + 1] : closed ? dirs[0] : d;
    const o = offs[i];
    const atCorner = fine && (drawn(i) || drawn(i > 0 ? i - 1 : closed ? k - 1 : i));
    if (!frame && (!fine || o === o) && !atCorner) {
      px.push(x + DX[d] / 2 + (fine && DX[d] === 0 ? o : 0));
      py.push(y + DY[d] / 2 + (fine && DY[d] === 0 ? o : 0));
      fixed.push(0);
    }
    x += DX[d];
    y += DY[d];
    const last = i + 1 === k;
    if (last && !closed) break;
    if (next !== d && (frame || (run[i] >= CORNER_RUN && run[last ? 0 : i + 1] >= CORNER_RUN))) {
      const j = last ? 0 : i + 1;
      const level = DY[d] === 0 ? beside(i, -1) : beside(j, 1);
      const upright = DX[d] === 0 ? beside(i, -1) : beside(j, 1);
      px.push(x + upright);
      py.push(y + level);
      fixed.push(1);
    }
  }
  if (ends) {
    px.push(ends[2]);
    py.push(ends[3]);
    fixed.push(1);
  }

  const n = px.length;
  const keep = new Uint8Array(n);
  const pinned = fixed.slice();
  if (!closed) {
    let a = 0;
    for (let i = 1; i < n; i++) {
      if (!fixed[i]) continue;
      simplify(px, py, a, i, n, tolerance, keep);
      a = i;
    }
  } else {
    let first = fixed.indexOf(1);
    if (first < 0) {
      first = 0;
      let far = 0;
      let farD = -1;
      for (let i = 1; i < n; i++) {
        const d = (px[i] - px[0]) ** 2 + (py[i] - py[0]) ** 2;
        if (d > farD) {
          farD = d;
          far = i;
        }
      }
      fixed[0] = fixed[far] = 1;
    }
    let a = first;
    for (let s = 1; s <= n; s++) {
      const i = (first + s) % n;
      if (!fixed[i]) continue;
      simplify(px, py, a, i, n, tolerance, keep);
      a = i;
    }
  }
  let kept: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) kept.push(i);
  const apart: number[] = [];
  for (const i of kept) {
    const last = apart[apart.length - 1];
    if (apart.length > 0 && i - last <= 2) {
      if (!pinned[i]) continue;
      if (!pinned[last]) apart.pop();
    }
    apart.push(i);
  }
  if (closed && apart.length > 1 && apart[0] + n - apart[apart.length - 1] <= 2) {
    if (!pinned[apart[apart.length - 1]]) apart.pop();
    else if (!pinned[apart[0]]) apart.shift();
  }
  if (!fine && (!closed || apart.length > 2)) kept = apart;
  const m = kept.length;

  const lines = new Float64Array(m * 4);
  const spans = new Int32Array(m);
  for (let v = 0; v < m; v++) {
    if (!closed && v === m - 1) break;
    spans[v] = (kept[(v + 1) % m] - kept[v] + n) % n || n;
    fitLine(px, py, kept[v], spans[v], n, lines, v * 4);
  }
  const vx = new Float64Array(m);
  const vy = new Float64Array(m);
  for (let v = 0; v < m; v++) {
    const i = kept[v];
    vx[v] = px[i];
    vy[v] = py[i];
    if (pinned[i] || m < 3) continue;
    const u = (v + m - 1) % m;
    const a = u * 4;
    const b = v * 4;
    const cross = lines[a + 2] * lines[b + 3] - lines[a + 3] * lines[b + 2];
    let nx: number;
    let ny: number;
    if (Math.abs(cross) > 0.1) {
      const t = ((lines[b] - lines[a]) * lines[b + 3] - (lines[b + 1] - lines[a + 1]) * lines[b + 2]) / cross;
      nx = lines[a] + t * lines[a + 2];
      ny = lines[a + 1] + t * lines[a + 3];
    } else {
      const ta = (px[i] - lines[a]) * lines[a + 2] + (py[i] - lines[a + 1]) * lines[a + 3];
      const tb = (px[i] - lines[b]) * lines[b + 2] + (py[i] - lines[b + 1]) * lines[b + 3];
      nx = (lines[a] + ta * lines[a + 2] + lines[b] + tb * lines[b + 2]) / 2;
      ny = (lines[a + 1] + ta * lines[a + 3] + lines[b + 1] + tb * lines[b + 3]) / 2;
    }
    let near = Infinity;
    for (let s = -spans[u]; s <= spans[v] && near > reach * reach; s++) {
      const j = (i + s + n) % n;
      near = Math.min(near, (px[j] - nx) ** 2 + (py[j] - ny) ** 2);
    }
    if (near <= reach * reach) {
      vx[v] = nx;
      vy[v] = ny;
    }
  }

  for (let v = 0; v < m; v++) {
    const u = (v + m - 1) % m;
    if (m < 3 || (!closed && v === 0)) continue;
    const i = kept[v];
    const h = kept[u];
    if ((vx[v] - vx[u]) * (px[i] - px[h]) + (vy[v] - vy[u]) * (py[i] - py[h]) > 0) continue;
    vx[v] = px[i];
    vy[v] = py[i];
    vx[u] = px[h];
    vy[u] = py[h];
  }

  let xs = Array.from(vx);
  let ys = Array.from(vy);
  let hard = kept.map((i, v) => pinned[i] === 1 || (!closed && (v === 0 || v === m - 1)));
  // shared with other arcs, must not move at all
  let node = kept.map((_, v) => !closed && (v === 0 || v === m - 1));
  for (const depth of fine ? FINE_CUT_DEPTHS : CUT_DEPTHS) {
    const count = xs.length;
    if (count < 3) break;
    const nx: number[] = [];
    const ny: number[] = [];
    const nh: boolean[] = [];
    const nn: boolean[] = [];
    for (let v = 0; v < count; v++) {
      const u = (v + count - 1) % count;
      const w = (v + 1) % count;
      if (!hard[v]) {
        const ax = xs[v] - xs[u], ay = ys[v] - ys[u];
        const bx = xs[w] - xs[v], by = ys[w] - ys[v];
        const la = Math.hypot(ax, ay);
        const lb = Math.hypot(bx, by);
        const sin = la > 0 && lb > 0 ? Math.abs(ax * by - ay * bx) / (la * lb) : 0;
        if (sin > 0.02 && sin < SOFT_TURN && ax * bx + ay * by > 0) {
          const cut = Math.min(la / 4, lb / 4, (2 * depth) / sin);
          nx.push(xs[v] - (ax / la) * cut, xs[v] + (bx / lb) * cut);
          ny.push(ys[v] - (ay / la) * cut, ys[v] + (by / lb) * cut);
          nh.push(false, false);
          nn.push(false, false);
          continue;
        }
      }
      nx.push(xs[v]);
      ny.push(ys[v]);
      nh.push(true);
      nn.push(node[v]);
    }
    xs = nx;
    ys = ny;
    hard = nh;
    node = nn;
  }
  const first = out.length;
  const last = xs.length - 1;
  for (let v = 0; v <= last; v++) {
    const x = node[v] ? xs[v] : snap(xs[v]);
    const y = node[v] ? ys[v] : snap(ys[v]);
    const n = out.length;
    const both = !closed && v === last && n - first === 2;
    if (n > first && out[n - 2] === x && out[n - 1] === y && !both) continue;
    out.push(x, y);
  }
  while (closed && out.length - first > 2 && out[first] === out[out.length - 2] && out[first + 1] === out[out.length - 1]) {
    out.length -= 2;
  }
}

function staircase(x0: number, y0: number, dirs: number[], ends: number[] | null, out: number[]): void {
  let x = x0;
  let y = y0;
  if (ends) out.push(ends[0], ends[1]);
  else if (dirs[0] !== dirs[dirs.length - 1]) out.push(x, y);
  for (let i = 0; i + 1 < dirs.length; i++) {
    x += DX[dirs[i]];
    y += DY[dirs[i]];
    if (dirs[i + 1] !== dirs[i]) out.push(x, y);
  }
  if (ends) out.push(ends[2], ends[3]);
}

function crossing(
  points: number[],
  arcStart: number[],
  startNode: number[],
  width: number,
  height: number,
  plain: Uint8Array,
): Set<number> {
  const again = new Set<number>();
  const cols = (width >> 2) + 1;
  const head = new Int32Array(cols * ((height >> 2) + 1)).fill(-1);
  const next: number[] = [];
  const held: number[] = [];
  const to = new Int32Array(points.length / 2);
  const owner = new Int32Array(points.length / 2);
  const side = (a: number, b: number, c: number) =>
    (points[b * 2] - points[a * 2]) * (points[c * 2 + 1] - points[a * 2 + 1]) -
    (points[b * 2 + 1] - points[a * 2 + 1]) * (points[c * 2] - points[a * 2]);
  const sharesRange = (p: number, q: number, r: number, s: number, axis: number) => {
    const [a, b, c, d] = [p, q, r, s].map((i) => points[i * 2 + axis]);
    return Math.max(Math.min(a, b), Math.min(c, d)) < Math.min(Math.max(a, b), Math.max(c, d));
  };
  const meet = (p: number, q: number, r: number, s: number) => {
    const rs = side(p, q, r) * side(p, q, s);
    const pq = side(r, s, p) * side(r, s, q);
    if (rs !== 0 || pq !== 0) return rs <= 0 && pq <= 0;
    if (side(p, q, r) !== 0 || side(p, q, s) !== 0 || side(r, s, p) !== 0) return false;
    return sharesRange(p, q, r, s, 0) || sharesRange(p, q, r, s, 1);
  };
  for (let arc = 0; arc + 1 < arcStart.length; arc++) {
    const p0 = arcStart[arc];
    const p1 = arcStart[arc + 1];
    for (let p = p0; p < (startNode[arc] < 0 ? p1 : p1 - 1); p++) {
      const q = p + 1 < p1 ? p + 1 : p0;
      to[p] = q;
      owner[p] = arc;
      const [ax, ay, bx, by] = [points[p * 2], points[p * 2 + 1], points[q * 2], points[q * 2 + 1]];
      for (let y = Math.min(ay, by) >> 2; y <= Math.max(ay, by) >> 2; y++) {
        for (let x = Math.min(ax, bx) >> 2; x <= Math.max(ax, bx) >> 2; x++) {
          const cell = y * cols + x;
          for (let k = head[cell]; k >= 0; k = next[k]) {
            const r = held[k];
            if (!meet(p, q, r, to[r])) continue;
            const other = owner[r];
            const size = (a: number) => plain[a] * 1e9 + arcStart[a + 1] - arcStart[a];
            again.add(size(other) <= size(arc) ? other : arc);
          }
          next.push(head[cell]);
          held.push(p);
          head[cell] = held.length - 1;
        }
      }
    }
  }
  for (const arc of again) if (plain[arc] === 2) again.delete(arc);
  return again;
}

function fitLine(
  px: number[],
  py: number[],
  first: number,
  span: number,
  n: number,
  out: Float64Array,
  at: number,
): void {
  let mx = 0;
  let my = 0;
  for (let s = 0; s <= span; s++) {
    mx += px[(first + s) % n];
    my += py[(first + s) % n];
  }
  mx /= span + 1;
  my /= span + 1;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let s = 0; s <= span; s++) {
    const x = px[(first + s) % n] - mx;
    const y = py[(first + s) % n] - my;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
  }
  const angle = Math.atan2(2 * sxy, sxx - syy) / 2;
  out[at] = mx;
  out[at + 1] = my;
  out[at + 2] = Math.cos(angle);
  out[at + 3] = Math.sin(angle);
}

// Douglas-Peucker, indices wrap at n
function simplify(
  px: number[],
  py: number[],
  a: number,
  b: number,
  n: number,
  tolerance: number,
  keep: Uint8Array,
): void {
  keep[a] = keep[b] = 1;
  const whole = (b - a + n) % n || n;
  const stack = [a, b];
  while (stack.length > 0) {
    const j = stack.pop()!;
    const i = stack.pop()!;
    const span = (j - i + n) % n || n;
    if (span < 2) continue;
    const ax = px[i];
    const ay = py[i];
    const bx = px[j] - ax;
    const by = py[j] - ay;
    const len2 = bx * bx + by * by;
    let far = -1;
    let farD = tolerance * tolerance;
    for (let s = 1; s < span; s++) {
      const m = (i + s) % n;
      const cx = px[m] - ax;
      const cy = py[m] - ay;
      let d: number;
      if (len2 === 0) d = cx * cx + cy * cy;
      else {
        const t = Math.max(0, Math.min(1, (cx * bx + cy * by) / len2));
        d = (cx - t * bx) ** 2 + (cy - t * by) ** 2;
      }
      if (d > farD) {
        farD = d;
        far = m;
      }
    }
    if (far < 0) continue;
    keep[far] = 1;
    stack.push(i, far, far, j);
  }

  let i = 0;
  let j = 1;
  while (j < whole && !keep[(a + j) % n]) j++;
  while (j < whole) {
    let k = j + 1;
    while (!keep[(a + k) % n]) k++;
    if (inLine(px, py, a + i, k - i, n, tolerance)) keep[(a + j) % n] = 0;
    else i = j;
    j = k;
  }
}

function inLine(px: number[], py: number[], first: number, span: number, n: number, tolerance: number): boolean {
  fitLine(px, py, first, span, n, FIT, 0);
  const [mx, my] = FIT;
  const nx = -FIT[3];
  const ny = FIT[2];
  const ax = px[first % n];
  const ay = py[first % n];
  const bx = px[(first + span) % n] - ax;
  const by = py[(first + span) % n] - ay;
  const len = Math.hypot(bx, by);
  if (len === 0) return false;
  for (let s = 0; s <= span; s++) {
    const x = px[(first + s) % n];
    const y = py[(first + s) % n];
    if (Math.abs((x - mx) * nx + (y - my) * ny) > 1.3 * tolerance) return false;
    if (Math.abs((x - ax) * by - (y - ay) * bx) > 2 * tolerance * len) return false;
  }
  return true;
}

// everyNode keeps every point, for walls built on the lines themselves
export function shapesOf(o: Outlines, inside: ArrayLike<number>, everyNode = false): Shapes {
  const arcs = o.left.length;
  const isIn = (label: number) => label >= 0 && !!inside[label];
  const side = new Uint8Array(arcs);
  const parent = new Int32Array(o.patchCount);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let a = 0; a < arcs; a++) {
    const l = isIn(o.left[a]);
    const r = isIn(o.right[a]);
    if (l && r) parent[find(o.leftPatch[a])] = find(o.rightPatch[a]);
    else if (l) side[a] = 1;
    else if (r) side[a] = 2;
  }

  const points: number[] = [];
  const ringStart: number[] = [0];
  const ringShape: number[] = [];
  const ringSweep: number[] = [];
  const gone = new Set<number>();
  const used = new Uint8Array(arcs);
  for (let first = 0; first < arcs; first++) {
    if (!side[first] || used[first]) continue;
    const begin = points.length;
    let sweep = 0;
    let a = first;
    for (;;) {
      used[a] = 1;
      const back = side[a] === 2;
      const p0 = o.arcStart[a];
      const p1 = o.arcStart[a + 1];
      const closed = o.startNode[a] < 0;
      if (back) for (let p = p1 - 1; p > (closed ? p0 - 1 : p0); p--) points.push(o.points[p * 2], o.points[p * 2 + 1]);
      else for (let p = p0; p < (closed ? p1 : p1 - 1); p++) points.push(o.points[p * 2], o.points[p * 2 + 1]);
      sweep += back ? -o.sweep[a] : o.sweep[a];
      if (closed) break;
      const node = back ? o.startNode[a] : o.endNode[a];
      let d = 0;
      while (o.nodeArcs[node * 4 + d] !== a * 2 + (back ? 0 : 1)) d++;
      d = (d + 2) & 3;
      let next = -1;
      for (const turn of [3, 0, 1]) {
        const slot = o.nodeArcs[node * 4 + ((d + turn) & 3)];
        if (slot >= 0 && side[slot >> 1] === (slot & 1 ? 2 : 1)) {
          next = slot >> 1;
          break;
        }
      }
      if (next < 0 || used[next]) break;
      a = next;
    }
    const inner = side[first] === 1 ? o.leftPatch[first] : o.rightPatch[first];
    if (!everyNode) points.length = tidyRing(points, begin);
    if (points.length - begin < 6) {
      points.length = begin;
      if (sweep < 0) gone.add(find(inner));
      continue;
    }
    ringStart.push(points.length / 2);
    ringShape.push(find(inner));
    ringSweep.push(sweep);
  }

  const order: number[] = [];
  const holes = new Map<number, number[]>();
  for (let i = 0; i < ringShape.length; i++) {
    if (gone.has(ringShape[i])) continue;
    if (ringSweep[i] < 0) order.push(i);
    else {
      const list = holes.get(ringShape[i]);
      if (list) list.push(i);
      else holes.set(ringShape[i], [i]);
    }
  }
  const out: Shapes = { points: [], ringStart: [0], shapeStart: [0] };
  const emit = (i: number) => {
    for (let p = ringStart[i] * 2; p < ringStart[i + 1] * 2; p++) out.points.push(points[p]);
    out.ringStart.push(out.points.length / 2);
  };
  for (const i of order) {
    emit(i);
    for (const h of holes.get(ringShape[i]) ?? []) emit(h);
    out.shapeStart.push(out.ringStart.length - 1);
  }
  return out;
}

function tidyRing(points: number[], begin: number): number {
  let ring = points.slice(begin);
  for (;;) {
    const n = ring.length / 2;
    if (n < 3) break;
    const kept: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = ((i + n - 1) % n) * 2;
      const b = i * 2;
      const c = ((i + 1) % n) * 2;
      const ux = ring[b] - ring[a], uy = ring[b + 1] - ring[a + 1];
      const vx = ring[c] - ring[b], vy = ring[c + 1] - ring[b + 1];
      if ((ux === 0 && uy === 0) || ((vx !== 0 || vy !== 0) && ux * vy - uy * vx === 0)) continue;
      kept.push(ring[b], ring[b + 1]);
    }
    if (kept.length === ring.length) break;
    ring = kept;
  }
  for (let i = 0; i < ring.length; i++) points[begin + i] = ring[i];
  return begin + ring.length;
}

export function flipShift(shift: EdgeShift, width: number, height: number): EdgeShift {
  const out = new Int8Array(shift.length).fill(NO_EDGE_SHIFT);
  for (let y = 0; y < height; y++) {
    const to = (height - 1 - y) * width;
    for (let x = 0; x < width; x++) {
      out[(to + x) * 2] = shift[(y * width + x) * 2];
      const above = y > 0 ? shift[((y - 1) * width + x) * 2 + 1] : NO_EDGE_SHIFT;
      if (above !== NO_EDGE_SHIFT) out[(to + x) * 2 + 1] = -above;
    }
  }
  return out;
}

// negative for an outline
export function ringArea2(s: Shapes, r: number): number {
  const p = s.points;
  const a = s.ringStart[r];
  const b = s.ringStart[r + 1];
  let sum = 0;
  for (let i = a, j = b - 1; i < b; j = i++) sum += p[j * 2] * p[i * 2 + 1] - p[i * 2] * p[j * 2 + 1];
  return sum;
}
