import { rgbToLab, type LAB, type RGB } from '../color/conversion';
import { deltaE2000 } from '../color/deltaE';
import { composite, type Filament, type Layer, type PrintSettings } from '../color/mixing';
import { nearestStack, withLitWhite } from './stackTable';
import { stackTables } from './tableCache';

export interface SolveOptions {
  target: RGB;
  colors: Filament[];
  base: Filament | null;
  baseThickness: number;
  settings: PrintSettings;
}

export interface RecipeResult {
  layers: Layer[];
  predicted: RGB;
  predictedLab: LAB;
  targetLab: LAB;
  deltaE: number;
  totalHeight: number;
}

export const idOrder = (a: Filament, b: Filament) => (a.id < b.id ? -1 : 1);

export function swatchSettings(base: Filament | null, baseThickness: number, settings: PrintSettings): PrintSettings {
  return withLitWhite({ base, baseMm: baseThickness, settings });
}

export function solveRecipe(o: SolveOptions): RecipeResult {
  const { base } = o;
  const colors = [...o.colors].sort(idOrder);
  const settings = swatchSettings(base, o.baseThickness, o.settings);
  const targetLab = rgbToLab(o.target);
  const table = stackTables.get({ colors, base, baseMm: o.baseThickness, settings });
  const layers = table.layersOf(nearestStack(table, targetLab).id);
  const filaments = new Map((base ? [base, ...colors] : colors).map((f) => [f.id, f]));
  const predicted = composite(layers, filaments, settings);
  const predictedLab = rgbToLab(predicted);
  return {
    layers,
    predicted,
    predictedLab,
    targetLab,
    deltaE: deltaE2000(predictedLab, targetLab),
    totalHeight: layers.reduce((sum, l) => sum + l.thickness, 0),
  };
}
