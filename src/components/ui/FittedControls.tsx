import { useLayoutEffect, useRef, type ComponentProps, type ElementRef } from 'react';
import { useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';

export const FOV = 38;
const FIT_MARGIN = 1.06;

export interface SceneBox {
  size: [number, number, number];
  floor: number;
}

type Vec3 = [number, number, number];

export function fitDistance({ size: [w, d, h], floor }: SceneBox, from: Vec3, aspect: number): number {
  const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const tanH = tanV * aspect;
  const back = new THREE.Vector3(...from).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
  const up = back.clone().cross(right);
  let dist = 0;
  for (const x of [-w / 2, w / 2]) {
    for (const z of [-d / 2, d / 2]) {
      for (const y of [floor, floor + h]) {
        const p = new THREE.Vector3(x, y, z);
        const spread = Math.max(Math.abs(p.dot(right)) / tanH, Math.abs(p.dot(up)) / tanV);
        dist = Math.max(dist, p.dot(back) + spread);
      }
    }
  }
  return dist * FIT_MARGIN;
}

type Props = ComponentProps<typeof OrbitControls> & { box: SceneBox; from: Vec3 };

// Refits in proportion, so orbit and zoom survive
export function FittedControls({ box, from, ...rest }: Props) {
  const camera = useThree((s) => s.camera);
  const aspect = useThree((s) => s.size.width / s.size.height);
  const invalidate = useThree((s) => s.invalidate);
  const controls = useRef<ElementRef<typeof OrbitControls>>(null);
  const fitted = useRef(0);
  const dist = fitDistance(box, from, aspect);

  useLayoutEffect(() => {
    const target = controls.current?.target;
    if (!target) return;
    const was = fitted.current || camera.position.distanceTo(target);
    camera.position.sub(target).multiplyScalar(dist / was).add(target);
    fitted.current = dist;
    invalidate();
  }, [camera, dist, invalidate]);

  return <OrbitControls ref={controls} minDistance={dist * 0.25} maxDistance={dist * 2} {...rest} />;
}
