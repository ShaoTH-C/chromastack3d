import { useEffect, useMemo, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { ticks, tickStep } from '../../lib/ticks';
import type { SceneBox } from './FittedControls';

type Vec3 = [number, number, number];
type Mm = [x: number, y: number, z: number];

export const AXES = 'axes';
const GAP = 0.3;
const TICK = 0.22;
const NUMBER_AT = GAP + 0.55;
const NAME_AT = GAP + 1.4;
const NAME_COLOR = { X: 'text-rose-400', Y: 'text-emerald-400', Z: 'text-sky-400' };

export const withAxes = ({ size: [w, d, h], floor }: SceneBox): SceneBox => ({ size: [w + 2, d + 2, h], floor });

function Label({ at, children, name }: { at: Vec3; children: string; name?: keyof typeof NAME_COLOR }) {
  return (
    <Html position={at} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
      <span className="block whitespace-nowrap text-[11px] leading-none tabular-nums text-ink-300">
        {name && <b className={NAME_COLOR[name]}>{name} </b>}
        {children}
      </span>
    </Html>
  );
}

export function PrintAxes({ box, mm }: { box: SceneBox; mm: Mm }) {
  const [near, setNear] = useState({ x: 1, z: 1 });
  useFrame(({ camera }) => {
    const x = camera.position.x < 0 ? -1 : 1;
    const z = camera.position.z < 0 ? -1 : 1;
    if (x !== near.x || z !== near.z) setNear({ x, z });
  });

  const narrow = useThree((s) => s.size.width < 420);
  const [w, d, h] = box.size;
  const [mmX, mmY, mmZ] = mm;
  const { lines, numbers, names } = useMemo(() => {
    const { floor } = box;
    const segments: number[] = [];
    const line = (a: Vec3, b: Vec3) => segments.push(...a, ...b);
    const numbers: { at: Vec3; text: string }[] = [];
    const step = tickStep(Math.max(mmX, mmY));
    const nameAt = (mm: number) => (Math.floor(mm / step / 2) + 0.5) * (step / mm);

    const zEdge = (near.z * d) / 2;
    const out = (v: number) => zEdge + near.z * v;
    line([-w / 2, floor, out(GAP)], [w / 2, floor, out(GAP)]);
    for (const v of ticks(mmX, step / 2)) {
      const x = (v / mmX - 0.5) * w;
      const labelled = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      line([x, floor, out(GAP)], [x, floor, out(GAP + (labelled ? TICK : TICK / 2))]);
      if (labelled) numbers.push({ at: [x, floor, out(NUMBER_AT)], text: String(v) });
    }

    const xEdge = (near.x * w) / 2;
    const side = (v: number) => xEdge + near.x * v;
    line([side(GAP), floor, d / 2], [side(GAP), floor, -d / 2]);
    for (const v of ticks(mmY, step / 2)) {
      const z = (0.5 - v / mmY) * d;
      const labelled = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      line([side(GAP), floor, z], [side(GAP + (labelled ? TICK : TICK / 2)), floor, z]);
      if (labelled) numbers.push({ at: [side(NUMBER_AT), floor, z], text: String(v) });
    }

    // whichever corner is on the left of the screen
    const left: [number, number] = near.x * near.z > 0 ? [-near.x, near.z] : [near.x, -near.z];
    const cx = left[0] * (w / 2 + GAP / 2);
    const cz = left[1] * (d / 2 + GAP / 2);
    line([cx, floor, cz], [cx, floor + h, cz]);
    const tick = (y: number, long: number) => line([cx, y, cz], [cx + left[0] * long, y, cz + left[1] * long]);
    tick(floor, TICK);
    tick(floor + h, TICK);
    for (const v of h > 2 ? ticks(mmZ, step / 2).slice(1) : []) {
      const y = floor + (v / mmZ) * h;
      const labelled = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      tick(y, labelled ? TICK : TICK / 2);
      if (labelled && v < 0.88 * mmZ) numbers.push({ at: [cx + left[0] * NUMBER_AT * 0.7, y, cz + left[1] * NUMBER_AT * 0.7], text: String(v) });
    }

    return {
      lines: new Float32Array(segments),
      numbers,
      names: {
        X: [(nameAt(mmX) - 0.5) * w, floor, out(NAME_AT)] as Vec3,
        Y: [side(NAME_AT), floor, (0.5 - nameAt(mmY)) * d] as Vec3,
        Z: [cx + left[0] * NUMBER_AT, floor + h, cz + left[1] * NUMBER_AT] as Vec3,
      },
    };
  }, [box, w, d, h, mmX, mmY, mmZ, near]);

  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(lines, 3));
    return g;
  }, [lines]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <>
      <lineSegments name={AXES} geometry={geometry}>
        <lineBasicMaterial color="#8b92a3" />
      </lineSegments>
      {numbers.map(({ at, text }, i) => (
        <Label key={i} at={at}>{text}</Label>
      ))}
      <Label at={names.X} name="X">{narrow ? '' : `${mmX.toFixed(0)} mm`}</Label>
      <Label at={names.Y} name="Y">{narrow ? '' : `${mmY.toFixed(0)} mm`}</Label>
      <Label at={names.Z} name="Z">{narrow ? '' : `${mmZ < 10 ? Number(mmZ.toFixed(2)) : mmZ.toFixed(0)} mm`}</Label>
    </>
  );
}
