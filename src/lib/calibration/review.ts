import { linearToRgb, rgbToLab, type RGB } from '../color/conversion';
import { deltaE2000 } from '../color/deltaE';
import type { Filament, KMCoefficients } from '../color/mixing';
import { libraryKM } from '../filaments/status';
import { STACK_LAYERS, stackReflectance } from './card';
import type { FitResult } from './fit';

const DOUBT_DE = 4;

export interface SpoolChange {
  id: string;
  before: RGB;
  after: RGB;
  moved: number;
  doubtful: boolean;
}

export function spoolChanges(fit: FitResult, baseId: string, filaments: Map<string, Filament>): SpoolChange[] {
  return fit.spools.flatMap((s) => {
    const f = filaments.get(s.id);
    if (!f) return [];
    const stack = new Array<string>(STACK_LAYERS).fill(s.id);
    stack[0] = baseId;
    const swatch = (km: KMCoefficients): RGB => {
      const [r, g, b] = stackReflectance(stack, baseId, new Map(filaments).set(s.id, { ...f, km }));
      return linearToRgb({ r, g, b });
    };
    const shipped = libraryKM(f);
    const before = swatch(s.before);
    const after = swatch(s.km);
    const moved = deltaE2000(rgbToLab(shipped ? swatch(shipped) : before), rgbToLab(after));
    return [{ id: s.id, before, after, moved, doubtful: !!shipped && moved > DOUBT_DE }];
  });
}
