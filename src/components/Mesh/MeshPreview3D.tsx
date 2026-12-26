import { useEffect, useMemo, useState } from 'react';
import { Eye, Loader2 } from 'lucide-react';
import { Canvas, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import type { RGB } from '../../lib/color/conversion';
import { resolveColorMap, type ColorMap } from '../../lib/mesh/colorMap';
import type { MeshData, MeshPlan, MeshTexture } from '../../lib/mesh/contract';
import { flatRanges, MAX_FLAT_RANGES } from '../../lib/mesh/flatRanges';
import { flatCos } from '../../lib/mesh/printable';
import { meshColorSource } from '../../hooks/useMeshSolver';
import { ErrorBoundary } from '../Layout/ErrorBoundary';
import { Choice } from '../ui/controls';
import { FittedControls, FOV, type SceneBox } from '../ui/FittedControls';
import { NoWebGL } from '../ui/NoWebGL';
import { AXES, PrintAxes, withAxes } from '../ui/PrintAxes';
import { setPreviewSource } from './previewShot';

const SCENE_SPAN = 8;
const VIEW_FROM: [number, number, number] = [7, 4.5, 8];
const WRAP_ID = { cylindrical: 1, spherical: 2, topDown: 3 } as const;

function dataTexture(tex: MeshTexture, rgba: Uint8ClampedArray = tex.rgba): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(rgba), tex.width, tex.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

function paint(plan: MeshPlan, pick: (bin: MeshPlan['bins'][number]) => RGB): Uint8ClampedArray {
  const lut = plan.bins.map((b) => {
    const c = pick(b);
    return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
  });
  const n = plan.texWidth * plan.texHeight;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const c = lut[plan.texelToBin[i]] ?? lut[0];
    out[i * 4] = c[0];
    out[i * 4 + 1] = c[1];
    out[i * 4 + 2] = c[2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

// same projection as wrapUv in lib/mesh/colorMap.ts
const WRAP_GLSL = `
uniform sampler2D tWall;
uniform sampler2D tFlat;
uniform int uWrap;
uniform float uFlat;
uniform float uFlatZ[${2 * MAX_FLAT_RANGES}];
uniform int uFlatCount;
uniform float uFlatTol;
uniform vec3 uSize;
varying vec3 vObj;
varying vec2 vTex;
vec2 printUv() {
  if (uWrap == 0) return vTex;
  if (uWrap == 3) return vec2(vObj.x / uSize.x + 0.5, 0.5 - vObj.y / uSize.y);
  float u = fract((atan(vObj.y, vObj.x) + 1.5707963) / 6.2831853 + 0.5);
  if (uWrap == 1) return vec2(u, 1.0 - vObj.z / uSize.z);
  float lat = atan(vObj.z - uSize.z * 0.5, length(vObj.xy));
  return vec2(u, 0.5 - lat / 3.14159265);
}
`;

interface Uniforms {
  tWall: { value: THREE.Texture | null };
  tFlat: { value: THREE.Texture | null };
  uWrap: { value: number };
  uFlat: { value: number };
  uFlatZ: { value: number[] };
  uFlatCount: { value: number };
  uFlatTol: { value: number };
  uSize: { value: THREE.Vector3 };
}

function makeMaterial(uniforms: Uniforms): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, flatShading: true });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj;\nvarying vec2 vTex;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;\nvTex = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${WRAP_GLSL}`)
      .replace(
        '#include <map_fragment>',
        `vec3 faceN = normalize(cross(dFdx(vObj), dFdy(vObj)));
         vec2 puv = printUv();
         bool onFace = false;
         if (abs(faceN.z) > uFlat) {
           for (int i = 0; i < ${MAX_FLAT_RANGES}; i++) {
             if (i < uFlatCount && vObj.z > uFlatZ[2 * i] - uFlatTol && vObj.z < uFlatZ[2 * i + 1] + uFlatTol) onFace = true;
           }
         }
         diffuseColor *= onFace ? texture2D(tFlat, puv) : texture2D(tWall, puv);`,
      );
  };
  m.customProgramCacheKey = () => 'chromastack-mesh';
  return m;
}

function Model({ mesh, map, plan, predicted }: { mesh: MeshData; map: ColorMap; plan: MeshPlan | null; predicted: boolean }) {
  const layerStep = useAppStore((s) => s.meshLayerMm);
  const nozzle = useAppStore((s) => s.settings.nozzle);
  const heightMm = useAppStore((s) => s.meshHeightMm);
  const { gl, scene, camera, invalidate } = useThree();
  const uniforms = useMemo<Uniforms>(
    () => ({ tWall: { value: null }, tFlat: { value: null }, uWrap: { value: 0 }, uFlat: { value: 1 }, uFlatZ: { value: new Array<number>(2 * MAX_FLAT_RANGES).fill(0) }, uFlatCount: { value: 0 }, uFlatTol: { value: 0 }, uSize: { value: new THREE.Vector3(1, 1, 1) } }),
    [],
  );
  const material = useMemo(() => makeMaterial(uniforms), [uniforms]);
  useEffect(() => () => material.dispose(), [material]);

  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    if (map.uv) g.setAttribute('uv', new THREE.BufferAttribute(map.uv, 2));
    return g;
  }, [mesh, map.uv]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const usable = plan && plan.texWidth === map.texture.width && plan.texHeight === map.texture.height ? plan : null;
  const textures = useMemo(() => {
    if (!predicted || !usable) {
      const t = dataTexture(map.texture);
      return [t, t];
    }
    return [
      dataTexture(map.texture, paint(usable, (b) => b.wall.predicted)),
      dataTexture(map.texture, paint(usable, (b) => b.flat.predicted)),
    ];
  }, [map.texture, usable, predicted]);
  useEffect(() => () => textures.forEach((t) => t.dispose()), [textures]);

  useEffect(() => {
    uniforms.tWall.value = textures[0];
    uniforms.tFlat.value = textures[1];
    uniforms.uWrap.value = map.wrap ? WRAP_ID[map.wrap] : 0;
    uniforms.uFlat.value = flatCos(layerStep, nozzle);
    // mm to file units
    const unit = mesh.size[2] / heightMm;
    const tol = 1.5 * layerStep;
    const faces = flatRanges(usable?.flatZ ?? [], 2 * tol);
    uniforms.uFlatZ.value = Array.from({ length: 2 * MAX_FLAT_RANGES }, (_, i) => (faces[i] ?? 0) * unit);
    uniforms.uFlatCount.value = faces.length / 2;
    uniforms.uFlatTol.value = tol * unit;
    uniforms.uSize.value.set(mesh.size[0], mesh.size[1], mesh.size[2]);
    invalidate();
  }, [uniforms, textures, map.wrap, mesh.size, layerStep, nozzle, heightMm, usable, invalidate]);

  useEffect(() => {
    setPreviewSource((copy) => {
      const axes = scene.getObjectByName(AXES);
      if (axes) axes.visible = false;
      gl.render(scene, camera);
      copy(gl.domElement);
      if (axes) axes.visible = true;
      invalidate();
    });
    return () => setPreviewSource(null);
  }, [gl, scene, camera, invalidate]);

  const scale = SCENE_SPAN / Math.hypot(...mesh.size);
  return (
    <group rotation={[-Math.PI / 2, 0, 0]} scale={scale} position={[0, (-mesh.size[2] * scale) / 2, 0]}>
      <mesh geometry={geometry} material={material} />
    </group>
  );
}

export function MeshPreview3D() {
  const t = useT();
  const mesh = useAppStore((s) => s.mesh);
  const plan = useAppStore((s) => s.meshPlan);
  const solving = useAppStore((s) => s.meshSolving);
  const kind = useAppStore((s) => s.meshColorKind);
  const solidHex = useAppStore((s) => s.meshSolidHex);
  const image = useAppStore((s) => s.meshImage);
  const imageTurn = useAppStore((s) => s.meshImageTurn);
  const mapping = useAppStore((s) => s.meshMapping);
  const heightMm = useAppStore((s) => s.meshHeightMm);
  const [view, setView] = useState<'predicted' | 'source'>('predicted');

  const map = useMemo(
    () =>
      mesh
        ? resolveColorMap(mesh, meshColorSource({ mesh, meshColorKind: kind, meshSolidHex: solidHex, meshImage: image, meshMapping: mapping, meshImageTurn: imageTurn }))
        : null,
    [mesh, kind, solidHex, image, mapping, imageTurn],
  );
  const box = useMemo<SceneBox>(() => {
    const [x, y, z] = (mesh?.size ?? [1, 1, 1]).map((v) => (v * SCENE_SPAN) / Math.hypot(...(mesh?.size ?? [1, 1, 1])));
    return { size: [x, y, z], floor: -z / 2 };
  }, [mesh]);
  if (!mesh || !map) return null;

  const scale = heightMm / mesh.size[2];
  return (
    <div className="card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
        <Eye className="h-4 w-4 text-accent-c" />
        <h2 className="h-section">{t('preview.title')}</h2>
        {solving && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-400" />}
        <div className="ml-auto">
          <Choice
            label={t('preview.title')}
            hideLabel
            value={view}
            options={[
              { value: 'predicted', text: t('preview.predicted') },
              { value: 'source', text: t('mesh.view.source') },
            ]}
            onChange={setView}
          />
        </div>
      </div>
      <div className="relative">
        <span className="pill tabular-nums absolute top-2.5 left-2.5 z-10 pointer-events-none">
          {[mesh.size[0] * scale, mesh.size[1] * scale, heightMm].map((v) => v.toFixed(0)).join(' × ')} mm
        </span>
        <div className="h-[300px] sm:h-[380px] lg:h-[460px] max-h-[62svh] rounded-lg overflow-hidden ring-1 ring-white/10 canvas-3d-bg cursor-grab active:cursor-grabbing">
          <ErrorBoundary fallback={<NoWebGL />}>
            <Canvas
              frameloop="demand"
              camera={{ position: VIEW_FROM, fov: FOV }}
              dpr={[1, 2]}
              flat
              gl={{ alpha: true, premultipliedAlpha: false }}
              style={{ background: 'transparent' }}
            >
              <ambientLight intensity={1.9} />
              <directionalLight position={[6, 10, 4]} intensity={1.5} />
              <directionalLight position={[-5, 4, -6]} intensity={0.35} />
              <Model mesh={mesh} map={map} plan={plan} predicted={view === 'predicted'} />
              <PrintAxes box={box} mm={[mesh.size[0] * scale, mesh.size[1] * scale, heightMm]} />
              <FittedControls box={withAxes(box)} from={VIEW_FROM} enablePan={false} />
            </Canvas>
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}

export default MeshPreview3D;
