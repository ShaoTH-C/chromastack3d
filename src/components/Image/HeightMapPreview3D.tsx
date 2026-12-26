import { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { rgbToLinear, type RGB } from '../../lib/color/conversion';
import { binHeight } from '../../lib/export/heightmap';
import { cellRects } from '../../lib/export/rects';
import { triangulate } from '../../lib/export/shapeMesh';
import type { BatchBinRecipe, QuantizedImage } from '../../lib/image/contract';
import { shapesOf, traceOutlines } from '../../lib/image/outlines';
import { ErrorBoundary } from '../Layout/ErrorBoundary';
import { FittedControls, FOV, type SceneBox } from '../ui/FittedControls';
import { NoWebGL } from '../ui/NoWebGL';
import { PrintAxes, withAxes } from '../ui/PrintAxes';

const SCENE_MAX = 8;
const HEIGHT_EXAG = 3;
const UNSOLVED_MM = 0.2;

const VIEW_FROM: [number, number, number] = [6, 6, 6];

type Color3 = [number, number, number];
const linear = (c: RGB): Color3 => {
  const { r, g, b } = rgbToLinear(c);
  return [r, g, b];
};

export interface ReliefOptions {
  physicalWidth: number;
  physicalHeight: number;
  baseThickness: number;
  baseColor: RGB;
}

export interface ReliefMesh {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  size: [number, number, number];
  heightMm: number;
}

type Point = [number, number, number];

class MeshBuilder {
  positions: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  point(p: Point, color: Color3): number {
    this.positions.push(p[0], p[1], p[2]);
    this.colors.push(color[0], color[1], color[2]);
    return this.positions.length / 3 - 1;
  }

  // Clockwise seen from outside
  quad(p0: Point, p1: Point, p2: Point, p3: Point, color: Color3) {
    const base = this.point(p0, color);
    this.point(p1, color);
    this.point(p2, color);
    this.point(p3, color);
    this.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
}

export function buildReliefMesh(
  q: QuantizedImage,
  recipes: BatchBinRecipe[] | null,
  opts: ReliefOptions,
): ReliefMesh {
  const { width: W, height: H, pixelToBin, bins, alphaMask } = q;
  const physW = opts.physicalWidth;
  const physH = opts.physicalHeight;
  const xyScale = SCENE_MAX / Math.max(physW, physH, 0.001);
  const zScale = xyScale * HEIGHT_EXAG;
  const sceneW = physW * xyScale;
  const sceneH = physH * xyScale;
  const xAt = (x: number) => (x / W - 0.5) * sceneW;
  const zAt = (y: number) => (y / H - 0.5) * sceneH;
  const baseZ = Math.max(0, opts.baseThickness) * zScale;
  const baseColor = linear(opts.baseColor);

  const byId = new Map((recipes ?? []).map((r) => [r.binId, r]));
  const binTop = new Float32Array(bins.length);
  const binColor: Color3[] = [];
  for (let i = 0; i < bins.length; i++) {
    const r = byId.get(bins[i].id);
    binTop[i] = r ? binHeight(r.binId, byId) * zScale : baseZ + UNSOLVED_MM * zScale;
    binColor.push(linear(r?.predicted ?? bins[i].color));
  }
  const topOf = (label: number) => (label >= 0 ? binTop[label] : 0);

  const labels = new Int32Array(W * H).fill(-1);
  let tallest = 0;
  for (let i = 0; i < W * H; i++) {
    const top = binTop[pixelToBin[i]];
    if ((alphaMask && !alphaMask[i]) || !(top > 0)) continue;
    labels[i] = pixelToBin[i];
    tallest = Math.max(tallest, top);
  }
  const o = traceOutlines(W, H, labels, null, q.edgeShift);
  const mb = new MeshBuilder();

  const inside = new Uint8Array(bins.length);
  for (let bin = 0; bin < bins.length; bin++) {
    if (!(binTop[bin] > 0)) continue;
    inside.fill(0);
    inside[bin] = 1;
    const y = binTop[bin];
    const s = shapesOf(o, inside);
    const points = mb.positions.length;
    const indices = mb.indices.length;
    let whole = true;
    for (let k = 0; whole && k + 1 < s.shapeStart.length; k++) {
      const tris = triangulate(s, k);
      if (!tris) {
        whole = false;
        break;
      }
      const first = s.ringStart[s.shapeStart[k]];
      const base = mb.positions.length / 3 - first;
      for (let p = first; p < s.ringStart[s.shapeStart[k + 1]]; p++) {
        mb.point([xAt(s.points[p * 2]), y, zAt(s.points[p * 2 + 1])], binColor[bin]);
      }
      for (const p of tris) mb.indices.push(base + p);
    }
    if (whole) continue;
    mb.positions.length = mb.colors.length = points;
    mb.indices.length = indices;
    const rects = cellRects(W, H, labels.map((l) => Number(l === bin)));
    for (let r = 0; r < rects.length; r += 5) {
      const x0 = xAt(rects[r]), x1 = xAt(rects[r + 1]);
      const z0 = zAt(rects[r + 2]), z1 = zAt(rects[r + 3]);
      mb.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], binColor[bin]);
    }
  }

  for (let a = 0; a < o.left.length; a++) {
    const tl = topOf(o.left[a]);
    const tr = topOf(o.right[a]);
    if (tl === tr) continue;
    const lo = Math.min(tl, tr);
    const hi = Math.max(tl, tr);
    const color = binColor[tl > tr ? o.left[a] : o.right[a]];
    const p0 = o.arcStart[a];
    const p1 = o.arcStart[a + 1];
    const closed = o.startNode[a] < 0;
    for (let p = p0; p < (closed ? p1 : p1 - 1); p++) {
      const n = p + 1 < p1 ? p + 1 : p0;
      // the wall faces away from the taller side
      const [from, to] = tl > tr ? [n, p] : [p, n];
      const xa = xAt(o.points[from * 2]), za = zAt(o.points[from * 2 + 1]);
      const xb = xAt(o.points[to * 2]), zb = zAt(o.points[to * 2 + 1]);
      const band = (y0: number, y1: number, c: Color3) => {
        if (y1 > y0 + 1e-7) mb.quad([xa, y0, za], [xb, y0, zb], [xb, y1, zb], [xa, y1, za], c);
      };
      band(lo, Math.min(hi, baseZ), baseColor);
      band(Math.max(lo, baseZ), hi, color);
    }
  }

  return {
    positions: new Float32Array(mb.positions),
    colors: new Float32Array(mb.colors),
    indices: new Uint32Array(mb.indices),
    size: [sceneW, sceneH, tallest],
    heightMm: tallest / zScale,
  };
}

function HeightMesh({ data }: { data: ReliefMesh }) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    g.setIndex(new THREE.BufferAttribute(data.indices, 1));
    g.computeVertexNormals();
    return g;
  }, [data]);

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  return (
    <mesh geometry={geometry}>
      <meshLambertMaterial vertexColors side={THREE.DoubleSide} />
    </mesh>
  );
}

export function HeightMapPreview3D() {
  const t = useT();
  const quantized = useAppStore((s) => s.quantized);
  const batch = useAppStore((s) => s.batch);
  const physicalWidth = useAppStore((s) => s.physicalWidth);
  const physicalHeight = useAppStore((s) => s.physicalHeight);
  const printFlipped = useAppStore((s) => s.settings.printFlipped ?? false);
  const baseThickness = useAppStore((s) => s.baseThickness);
  const base = useAppStore((s) =>
    s.baseFilamentId ? s.filamentMap.get(s.baseFilamentId) : undefined,
  );
  const [no3d, setNo3d] = useState(false);

  const meshData = useMemo(() => {
    if (!quantized) return null;
    return buildReliefMesh(quantized, batch?.recipes ?? null, {
      physicalWidth,
      physicalHeight,
      baseThickness: base ? baseThickness : 0,
      baseColor: base?.color ?? { r: 1, g: 1, b: 1 },
    });
  }, [quantized, batch, physicalWidth, physicalHeight, base, baseThickness]);

  const box = useMemo(() => ({ size: meshData?.size ?? [1, 1, 1], floor: 0 }) as SceneBox, [meshData]);
  if (!meshData) return null;

  return (
    <div className="relative">
      {!no3d && (
        <div className="absolute top-2.5 left-2.5 z-10 flex gap-2 pointer-events-none">
          <span className="pill tabular-nums">
            {physicalWidth.toFixed(0)} × {physicalHeight.toFixed(0)} × {Number(meshData.heightMm.toFixed(2))} mm
          </span>
          <span className="pill">{t('relief3d.exaggerated').replace('{n}', String(HEIGHT_EXAG))}</span>
          {printFlipped && <span className="pill">{t('relief3d.viewingSide')}</span>}
        </div>
      )}
      <div className="h-[280px] sm:h-[360px] lg:h-[440px] max-h-[62svh] rounded-lg overflow-hidden ring-1 ring-white/10 canvas-3d-bg cursor-grab active:cursor-grabbing">
        <ErrorBoundary fallback={<NoWebGL onShow={setNo3d} />}>
          <Canvas
            frameloop="demand"
            camera={{ position: VIEW_FROM, fov: FOV }}
            dpr={[1, 2]}
            flat
            gl={{ alpha: true, premultipliedAlpha: false }}
            style={{ background: 'transparent' }}
          >
            {/* adds up to pi on the top face, so it shows the predicted color */}
            <ambientLight intensity={1.6} />
            <directionalLight position={[6, 10, 4]} intensity={1.5} />
            <directionalLight position={[-4, 5, -6]} intensity={0.57} />
            <HeightMesh data={meshData} />
            <PrintAxes box={box} mm={[physicalWidth, physicalHeight, meshData.heightMm]} />
            <FittedControls box={withAxes(box)} from={VIEW_FROM} maxPolarAngle={Math.PI / 2.05} />
          </Canvas>
        </ErrorBoundary>
      </div>
    </div>
  );
}

export default HeightMapPreview3D;
