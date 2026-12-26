export interface Soup {
  positions: Float32Array;
  uv: Float32Array;
}

export function latheSoup(profile: [number, number][], segments: number): Soup {
  const pos: number[] = [];
  const uv: number[] = [];
  const zMin = profile[0][1];
  const zMax = profile[profile.length - 1][1];
  const span = zMax - zMin || 1;
  const point = (r: number, z: number, s: number) => {
    // u = 0.5 faces -Y, and the seam has to close bit for bit
    const a = ((s % segments) / segments - 0.5) * 2 * Math.PI - Math.PI / 2;
    pos.push(r * Math.cos(a), r * Math.sin(a), z - zMin);
    uv.push(s / segments, 1 - (z - zMin) / span);
  };
  for (let s = 0; s < segments; s++) {
    for (let i = 0; i + 1 < profile.length; i++) {
      const [r0, z0] = profile[i];
      const [r1, z1] = profile[i + 1];
      if (r0 > 0) {
        point(r0, z0, s);
        point(r0, z0, s + 1);
        point(r1, z1, s + 1);
      }
      if (r1 > 0) {
        point(r0, z0, s);
        point(r1, z1, s + 1);
        point(r1, z1, s);
      }
    }
    const [rb, zb] = profile[0];
    if (rb > 0) {
      point(0, zb, s + 0.5);
      point(rb, zb, s + 1);
      point(rb, zb, s);
    }
    const [rt, zt] = profile[profile.length - 1];
    if (rt > 0) {
      point(0, zt, s + 0.5);
      point(rt, zt, s);
      point(rt, zt, s + 1);
    }
  }
  return { positions: new Float32Array(pos), uv: new Float32Array(uv) };
}
