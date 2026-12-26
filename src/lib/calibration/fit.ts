import type { LAB, RGB } from '../color/conversion';
import { linearToRgb } from '../color/conversion';
import { deltaE2000 } from '../color/deltaE';
import { filamentKM, layerRT, overlay } from '../color/km';
import type { Filament, KMCoefficients } from '../color/mixing';
import { P3_TO_SRGB, SRGB_TO_P3, times } from '../color/p3';
import { libraryKM } from '../filaments/status';
import { BACKING, cardMm, STACK_LAYERS } from './card';

type Triple = [number, number, number];

export interface PatchObservation {
  stack: string[];
  ratio: Triple;
  clipped?: boolean[];
}

export interface FitInput {
  baseId: string;
  filaments: Map<string, Filament>;
  observations: PatchObservation[];
  // ratios are in Display P3
  p3?: boolean;
  // the table next to the card, relative to its white
  around?: Triple;
  baseMm?: number;
  layerMm?: number;
}

export interface SpoolFit {
  id: string;
  before: KMCoefficients;
  km: KMCoefficients;
}

export interface PatchFit {
  photographed: RGB;
  before: RGB;
  after: RGB;
  deBefore: number;
  deAfter: number;
  outlier: boolean;
}

export type FitVerdict = 'good' | 'usable' | 'retake';
export type FitReason = 'ok' | 'fewPatches' | 'wrongCard' | 'outliers' | 'residual' | 'camera' | 'noReference';

export interface FitResult {
  spools: SpoolFit[];
  patches: PatchFit[];
  meanBefore: number;
  maxBefore: number;
  meanAfter: number;
  maxAfter: number;
  verdict: FitVerdict;
  reason: FitReason;
  camera: Camera;
}

export interface Camera {
  gamma: number;
  mix: number;
}

const K_MIN = 1e-4;
// pull towards the prior, in log units
const W_MEASURED = 12;
const W_GUESS = 0.15;
const W_CALIBRATED = 1;
// any looser and an unknown white turns pink
const W_OWN_BASE = 4;
const W_CAMERA_GAMMA = 6;
const W_CAMERA_MIX = 12;
const CAMERA_PARAMS = 2;
const HUBER = 4;
const OUTLIER_DE = 10;
const MIN_PATCHES = 8;
const MISMATCH_DE = 30;

const SRGB_TO_XYZ = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
];
const P3_TO_XYZ = [
  [0.4865709, 0.2656677, 0.1982173],
  [0.2289746, 0.6917385, 0.0792869],
  [0, 0.0451134, 1.0439444],
];
const WP = SRGB_TO_XYZ.map((r) => r[0] + r[1] + r[2]);
const PAPER: Triple = [BACKING, BACKING, BACKING];

function labOfLinear(c: ArrayLike<number>, M: number[][], out: Float64Array, o: number) {
  let fx = 0;
  let fy = 0;
  let fz = 0;
  for (let i = 0; i < 3; i++) {
    const v = Math.max(0, M[i][0] * c[0] + M[i][1] * c[1] + M[i][2] * c[2]) / WP[i];
    const f = v > 216 / 24389 ? Math.cbrt(v) : ((24389 / 27) * v + 16) / 116;
    if (i === 0) fx = f;
    else if (i === 1) fy = f;
    else fz = f;
  }
  out[o] = 116 * fy - 16;
  out[o + 1] = 500 * (fx - fy);
  out[o + 2] = 200 * (fy - fz);
}

interface Model {
  runs: { f: number; mm: number }[][];
  whiteRuns: { f: number; mm: number }[];
}

function runsOf(stack: string[], baseId: string, index: Map<string, number>, baseMm: number, layerMm: number) {
  const ids = [baseId, ...stack];
  const out: { f: number; mm: number }[] = [];
  let i = 0;
  while (i < ids.length) {
    let j = i + 1;
    while (j < ids.length && ids[j] === ids[i]) j++;
    const f = index.get(ids[i]);
    if (f !== undefined) out.push({ f, mm: (j - i) * layerMm + (i === 0 ? baseMm - layerMm : 0) });
    i = j;
  }
  return out;
}

function reflect(runs: { f: number; mm: number }[], p: ArrayLike<number>, backing: Triple, p3: boolean): Triple {
  const out: Triple = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    let r = backing[c];
    for (const { f, mm } of runs) {
      r = overlay(layerRT(Math.exp(p[f * 6 + c]), Math.exp(p[f * 6 + 3 + c]), mm), r);
    }
    out[c] = r;
  }
  return p3 ? times(SRGB_TO_P3, out) : out;
}

// the card is thin enough for a dark table to show through
function tableUnder(around: Triple | undefined, white: (backing: Triple) => Triple, p3: boolean): Triple {
  let under = PAPER;
  if (!around) return under;
  for (let round = 0; round < 6; round++) {
    const w = white(under);
    const seen: Triple = [around[0] * w[0], around[1] * w[1], around[2] * w[2]];
    under = (p3 ? times(P3_TO_SRGB, seen) : seen).map((v) => Math.min(0.95, Math.max(0.01, v))) as Triple;
  }
  return under;
}

const cameraOf = (p: ArrayLike<number>, o: number): Camera => ({ gamma: Math.exp(p[o]), mix: p[o + 1] });

function throughCamera(rel: Triple, cam: Camera, out: Triple) {
  const sum = rel[0] + rel[1] + rel[2];
  for (let c = 0; c < 3; c++) {
    const v = rel[c] * (1 - 3 * cam.mix) + cam.mix * sum;
    out[c] = Math.pow(Math.max(v, 1e-6), cam.gamma);
  }
}

function undoCamera(shot: ArrayLike<number>, cam: Camera, out: Triple) {
  const lin = [0, 1, 2].map((c) => Math.pow(Math.max(shot[c], 1e-6), 1 / cam.gamma));
  const sum = lin[0] + lin[1] + lin[2];
  for (let c = 0; c < 3; c++) out[c] = Math.max(0, (lin[c] - cam.mix * sum) / (1 - 3 * cam.mix));
}

function cholesky(A: Float64Array[], b: Float64Array): Float64Array | null {
  const n = b.length;
  const L = A.map((r) => Float64Array.from(r));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = L[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0) return null;
        L[i][i] = Math.sqrt(s);
      } else {
        L[i][j] = s / L[j][j];
      }
    }
  }
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * x[k];
    x[i] = s / L[i][i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

function levenbergMarquardt(
  residuals: (p: Float64Array) => Float64Array,
  start: ArrayLike<number>,
  free: number[],
  robust: number,
  iterations = 40,
): Float64Array {
  const weighted = (p: Float64Array) => {
    const r = residuals(p);
    for (let i = 0; i < robust; i += 3) {
      const q = Math.hypot(r[i], r[i + 1], r[i + 2]);
      if (q > HUBER) {
        const w = Math.sqrt(HUBER * (2 * q - HUBER)) / q;
        r[i] *= w;
        r[i + 1] *= w;
        r[i + 2] *= w;
      }
    }
    return r;
  };
  const sq = (r: Float64Array) => r.reduce((s, v) => s + v * v, 0);
  let p = Float64Array.from(start);
  let r = weighted(p);
  let cost = sq(r);
  let lambda = 1e-2;
  const n = free.length;
  const STEP = 1e-4;
  for (let it = 0; it < iterations; it++) {
    const J = free.map((j) => {
      const q = Float64Array.from(p);
      q[j] += STEP;
      const rq = weighted(q);
      for (let i = 0; i < rq.length; i++) rq[i] = (rq[i] - r[i]) / STEP;
      return rq;
    });
    const A = Array.from({ length: n }, () => new Float64Array(n));
    const g = new Float64Array(n);
    for (let a = 0; a < n; a++) {
      for (let b = a; b < n; b++) {
        let s = 0;
        for (let i = 0; i < r.length; i++) s += J[a][i] * J[b][i];
        A[a][b] = s;
        A[b][a] = s;
      }
      let s = 0;
      for (let i = 0; i < r.length; i++) s += J[a][i] * r[i];
      g[a] = -s;
    }
    let moved = false;
    for (let attempt = 0; attempt < 8; attempt++) {
      const B = A.map((row, i) => {
        const c = Float64Array.from(row);
        c[i] += lambda * (row[i] + 1e-6);
        return c;
      });
      const dx = cholesky(B, g);
      if (dx) {
        const q = Float64Array.from(p);
        free.forEach((j, i) => (q[j] += dx[i]));
        const rq = weighted(q);
        const cq = sq(rq);
        if (cq < cost) {
          const gain = (cost - cq) / cost;
          p = q;
          r = rq;
          cost = cq;
          lambda = Math.max(lambda / 5, 1e-9);
          moved = true;
          if (gain < 1e-7) return p;
          break;
        }
      }
      lambda *= 10;
    }
    if (!moved) break;
  }
  return p;
}

function toRgb(c: Triple, p3: boolean): RGB {
  const [r, g, b] = p3 ? times(P3_TO_SRGB, c) : c;
  return linearToRgb({ r, g, b });
}

const LAB = new Float64Array(3);
function labOf(c: Triple, M: number[][]): LAB {
  labOfLinear(c, M, LAB, 0);
  return { l: LAB[0], a: LAB[1], b: LAB[2] };
}

const builtIn = (f: Filament) => !!f.km && !!libraryKM(f);

export function hasReference(ids: string[], baseId: string, filaments: Map<string, Filament>): boolean {
  return ids.some((id) => {
    const f = filaments.get(id);
    return id !== baseId && !!f && builtIn(f);
  });
}

export interface Evidence {
  patches: number;
  outliers: number;
  meanKept: number;
  camera: Camera;
  reference: boolean;
  mismatch: number;
}

export function judge(e: Evidence): { verdict: FitVerdict; reason: FitReason } {
  const cameraOff = e.camera.gamma < 0.6 || e.camera.gamma > 1.7 || Math.abs(e.camera.mix) > 0.15;
  if (e.patches < MIN_PATCHES) return { verdict: 'retake', reason: 'fewPatches' };
  if (e.mismatch > MISMATCH_DE || e.outliers > 0.4 * e.patches) return { verdict: 'retake', reason: 'wrongCard' };
  if (e.outliers > Math.max(2, e.patches * 0.15)) return { verdict: 'retake', reason: 'outliers' };
  if (e.meanKept > 6) return { verdict: 'retake', reason: 'residual' };
  if (cameraOff) return { verdict: 'retake', reason: 'camera' };
  if (e.outliers > 0) return { verdict: 'usable', reason: 'outliers' };
  if (e.meanKept > 3.5) return { verdict: 'usable', reason: 'residual' };
  if (!e.reference) return { verdict: 'usable', reason: 'noReference' };
  return { verdict: 'good', reason: 'ok' };
}

export function fitCard(input: FitInput): FitResult {
  const { baseId, filaments, p3 = false } = input;
  const M = p3 ? P3_TO_XYZ : SRGB_TO_XYZ;
  const ids: string[] = [];
  const index = new Map<string, number>();
  const add = (id: string) => {
    if (!index.has(id) && filaments.has(id)) {
      index.set(id, ids.length);
      ids.push(id);
    }
  };
  add(baseId);
  for (const o of input.observations) o.stack.forEach(add);

  const obs = input.observations.filter((o) => o.stack.every((id) => index.has(id)));
  const reference = hasReference(ids, baseId, filaments);
  const stock = cardMm();
  const { baseMm = stock.baseMm, layerMm = stock.layerMm } = input;
  const model: Model = {
    runs: obs.map((o) => runsOf(o.stack, baseId, index, baseMm, layerMm)),
    whiteRuns: runsOf(new Array<string>(STACK_LAYERS).fill(baseId), baseId, index, baseMm, layerMm),
  };
  const nk = ids.length * 6;
  const stored = new Float64Array(nk + CAMERA_PARAMS);
  const prior = new Float64Array(nk + CAMERA_PARAMS);
  const weight = new Float64Array(nk + CAMERA_PARAMS);
  const before = ids.map((id) => filamentKM(filaments.get(id)!));
  const put = (to: Float64Array, f: number, km: KMCoefficients) => {
    for (let c = 0; c < 3; c++) {
      to[f * 6 + c] = Math.log(Math.max(km.k[c], K_MIN));
      to[f * 6 + 3 + c] = Math.log(Math.max(km.s[c], K_MIN));
    }
  };
  ids.forEach((id, f) => {
    const spool = filaments.get(id)!;
    put(stored, f, before[f]);
    put(prior, f, (builtIn(spool) && libraryKM(spool)) || before[f]);
    const w = builtIn(spool) ? W_MEASURED : id === baseId ? W_OWN_BASE : spool.km ? W_CALIBRATED : W_GUESS;
    weight.fill(w, f * 6, f * 6 + 6);
  });
  weight[nk] = W_CAMERA_GAMMA;
  weight[nk + 1] = W_CAMERA_MIX;

  const backing = tableUnder(input.around, (under) => reflect(model.whiteRuns, prior, under, p3), p3);
  const paper = reflect(model.whiteRuns, prior, PAPER, p3);
  const seen = new Float64Array(obs.length * 3);
  const chroma = new Float64Array(obs.length);
  const tmp: Triple = [0, 0, 0];
  // a clipped channel only says "at least this much"
  const readShot = (i: number, expected: ArrayLike<number>) => {
    const { ratio, clipped } = obs[i];
    for (let c = 0; c < 3; c++) tmp[c] = Math.max(ratio[c], clipped?.[c] ? expected[c] : 0) * paper[c];
    labOfLinear(tmp, M, seen, i * 3);
  };
  obs.forEach((_, i) => {
    readShot(i, [0, 0, 0]);
    chroma[i] = 1 + 0.045 * Math.hypot(seen[i * 3 + 1], seen[i * 3 + 2]);
  });

  const nRes = obs.length * 3;
  const cam: Triple = [0, 0, 0];
  const residuals = (p: Float64Array) => {
    const out = new Float64Array(nRes + prior.length);
    const white = reflect(model.whiteRuns, p, backing, p3);
    const camera = cameraOf(p, nk);
    for (let i = 0; i < obs.length; i++) {
      const rel = reflect(model.runs[i], p, backing, p3);
      for (let c = 0; c < 3; c++) rel[c] /= white[c];
      throughCamera(rel, camera, cam);
      if (obs[i].clipped?.some(Boolean)) readShot(i, cam);
      for (let c = 0; c < 3; c++) cam[c] *= paper[c];
      labOfLinear(cam, M, out, i * 3);
      out[i * 3] -= seen[i * 3];
      out[i * 3 + 1] = (out[i * 3 + 1] - seen[i * 3 + 1]) / chroma[i];
      out[i * 3 + 2] = (out[i * 3 + 2] - seen[i * 3 + 2]) / chroma[i];
    }
    for (let j = 0; j < prior.length; j++) out[nRes + j] = weight[j] * (p[j] - prior[j]);
    return out;
  };

  const kmFree = Array.from({ length: nk }, (_, j) => j);
  // on the measured boards a free tone curve soaks up what the model gets wrong
  const camFree = reference ? [nk, nk + 1] : [];
  const enough = obs.length >= MIN_PATCHES;
  let pBefore: Float64Array = stored;
  let pAfter: Float64Array = stored;
  if (enough && reference) {
    pBefore = levenbergMarquardt(residuals, stored, camFree, nRes, 20);
    pAfter = levenbergMarquardt(residuals, pBefore, [...kmFree, ...camFree], nRes);
  } else if (enough) {
    pAfter = levenbergMarquardt(residuals, stored, kmFree, nRes);
  }

  const cameraAfter = cameraOf(pAfter, nk);
  const patches = obs.map((o, i) => {
    const score = (p: Float64Array) => {
      const white = reflect(model.whiteRuns, p, backing, p3);
      const onPaper = reflect(model.whiteRuns, p, PAPER, p3);
      const predicted = reflect(model.runs[i], p, backing, p3);
      const shot: Triple = [0, 0, 0];
      undoCamera(o.ratio, cameraOf(p, nk), shot);
      for (let c = 0; c < 3; c++) {
        predicted[c] *= onPaper[c] / white[c];
        shot[c] *= onPaper[c];
        if (o.clipped?.[c]) shot[c] = Math.max(shot[c], predicted[c]);
      }
      return { predicted, shot, de: deltaE2000(labOf(predicted, M), labOf(shot, M)) };
    };
    const b = score(pBefore);
    const a = score(pAfter);
    return {
      photographed: toRgb(a.shot, p3),
      before: toRgb(b.predicted, p3),
      after: toRgb(a.predicted, p3),
      deBefore: b.de,
      deAfter: a.de,
      outlier: a.de > OUTLIER_DE,
    };
  });

  const stat = (pick: (p: PatchFit) => number) => {
    const v = patches.map(pick);
    return v.length ? [v.reduce((s, x) => s + x, 0) / v.length, Math.max(...v)] : [0, 0];
  };
  const [meanBefore, maxBefore] = stat((p) => p.deBefore);
  const [meanAfter, maxAfter] = stat((p) => p.deAfter);
  const outliers = patches.filter((p) => p.outlier).length;
  const kept = patches.filter((p) => !p.outlier);
  const meanKept = kept.length ? kept.reduce((s, p) => s + p.deAfter, 0) / kept.length : 0;

  let mismatch = 0;
  for (const id of ids) {
    if (id === baseId) continue;
    let most = 0;
    let de = 0;
    obs.forEach((o, i) => {
      if (o.stack.some((s) => s !== id && s !== baseId)) return;
      const n = o.stack.filter((s) => s === id).length;
      if (n > most) [most, de] = [n, patches[i].deBefore];
    });
    mismatch = Math.max(mismatch, de);
  }
  const { verdict, reason } = judge({
    patches: obs.length,
    outliers,
    meanKept,
    camera: cameraAfter,
    reference,
    mismatch,
  });

  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  const spools = ids.map((id, f) => ({
    id,
    before: before[f],
    km: {
      k: [0, 1, 2].map((c) => round(Math.exp(pAfter[f * 6 + c]))) as Triple,
      s: [0, 1, 2].map((c) => round(Math.exp(pAfter[f * 6 + 3 + c]))) as Triple,
    },
  }));
  return {
    spools,
    patches,
    meanBefore,
    maxBefore,
    meanAfter,
    maxAfter,
    verdict,
    reason,
    camera: cameraAfter,
  };
}
