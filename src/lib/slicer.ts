export const NOZZLES = [0.2, 0.4, 0.6, 0.8];
export const DEFAULT_NOZZLE = 0.4;

export const MATERIALS = ['PLA', 'PETG'] as const;
export type Material = (typeof MATERIALS)[number];
export const DEFAULT_MATERIAL: Material = 'PLA';

// inside the limits of Bambu's machine profiles
const LAYER_STEPS: Record<number, number[]> = {
  0.2: [0.06, 0.08, 0.1, 0.12],
  0.4: [0.08, 0.12, 0.16, 0.2],
  0.6: [0.12, 0.18, 0.24, 0.3],
  0.8: [0.16, 0.24, 0.32, 0.4],
};

export const layerSteps = (nozzle = DEFAULT_NOZZLE) => LAYER_STEPS[nozzle];
export const firstLayer = (nozzle = DEFAULT_NOZZLE) => nozzle / 2;
export const lineWidth = (nozzle = DEFAULT_NOZZLE) => nozzle + 0.02;

export const flatStep = (nozzle?: number) => Math.max(0.08, layerSteps(nozzle)[0]);
export const meshStep = (nozzle = DEFAULT_NOZZLE) => layerSteps(nozzle)[nozzle < 0.4 ? 2 : 1];

export const nearest = (options: number[], v: number) =>
  options.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
