import type { Filament, KMCoefficients } from '../color/mixing';
import { BAMBU_COLORS } from './bambuColors';
import { DEFAULT_FILAMENTS } from './defaults';

export type SpoolStatus = 'calibrated' | 'measured' | 'estimated';

export function spoolStatus(f: Pick<Filament, 'km' | 'calibratedAt'>): SpoolStatus {
  if (!f.km) return 'estimated';
  return f.calibratedAt ? 'calibrated' : 'measured';
}

export interface BuiltIn {
  hex: string;
  td?: number;
  km?: KMCoefficients;
}

const officialHex = new Map<string, string>();
for (const rows of Object.values(BAMBU_COLORS)) {
  for (const [code, hex] of rows) officialHex.set(`bambu-${code}`, hex);
}

export function builtIn(id: string): BuiltIn | undefined {
  const measured = DEFAULT_FILAMENTS.find((f) => f.id === id);
  if (measured) return { hex: measured.hex, td: measured.td, km: measured.km };
  const hex = officialHex.get(id);
  return hex ? { hex } : undefined;
}

export function libraryKM(f: Pick<Filament, 'id' | 'hex'>): KMCoefficients | undefined {
  const b = builtIn(f.id);
  return b?.hex === f.hex.toLowerCase() ? b.km : undefined;
}

export function resetPatch(f: Filament): Pick<Filament, 'hex' | 'td' | 'km' | 'calibratedAt'> | null {
  const b = builtIn(f.id);
  if (!b) return f.calibratedAt ? { hex: f.hex, td: f.td, km: undefined, calibratedAt: undefined } : null;
  const same = f.hex.toLowerCase() === b.hex && !f.calibratedAt && !!f.km === !!b.km;
  return same ? null : { hex: b.hex, td: b.td ?? f.td, km: b.km, calibratedAt: undefined };
}
