import type { MeshData, MeshTexture } from './contract';
import { latheSoup } from './shapes';

const HEIGHT = 30;
// mixes the default spools reach on a wall within ΔE 3
const BANDS: [number, number, number][] = [
  [223, 114, 162],
  [220, 122, 78],
  [236, 238, 82],
  [108, 171, 80],
  [96, 157, 228],
];

function bandTexture(): MeshTexture {
  const width = 1024;
  const height = 512;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wave = 0.035 * Math.sin((x / width) * Math.PI * 6);
      const band = Math.min(BANDS.length - 1, Math.max(0, Math.floor((y / height + wave) * BANDS.length)));
      rgba.set([...BANDS[band], 255], (y * width + x) * 4);
    }
  }
  return { rgba, width, height };
}

export function sampleMesh(name: string): MeshData {
  const profile: [number, number][] = [];
  const rings = 40;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const s = Math.sin(Math.PI * (0.15 + 0.95 * t));
    profile.push([6 + 7 * s * s, t * HEIGHT]);
  }
  const { positions, uv } = latheSoup(profile, 72);
  let radius = 0;
  for (const [r] of profile) radius = Math.max(radius, r);
  return {
    positions,
    uv,
    texture: bandTexture(),
    size: [radius * 2, radius * 2, HEIGHT],
    unitMm: 1,
    source: { name, format: 'glb', triangleCount: positions.length / 9 },
  };
}
