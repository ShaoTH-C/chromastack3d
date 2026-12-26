// K and S fitted to photographed stacks from ChromaPrint3D, data/dbs/PLA/BambuLab
// https://github.com/Neroued/ChromaPrint3D, Apache-2.0

import type { Filament } from '../color/mixing';
import { hexToRgb } from '../color/conversion';
import { officialNames, typicalTd, type BambuColor, type BambuLine } from './bambuColors';

export const LIBRARY_REV = 1;

type Triple = [number, number, number];

function basic(id: string, color: string, hex: string, td: number, k: Triple, s: Triple): Filament {
  return {
    id,
    brand: 'Bambu Lab',
    name: `PLA Basic ${color}`,
    hex,
    td,
    color: hexToRgb(hex),
    km: { k, s },
  };
}

export const DEFAULT_FILAMENTS: Filament[] = [
  basic('bambu-cyan', 'Cyan', '#0086d6', 1.6, [7.057, 2.085, 0.178], [0.761, 1.21, 1.482]),
  basic('bambu-magenta', 'Magenta', '#ec008c', 1.4, [0.337, 9.593, 3.101], [2.468, 1.806, 2.175]),
  basic('bambu-yellow', 'Yellow', '#f4ee2a', 2.4, [0.082, 0.042, 18.917], [1.054, 1.971, 1.896]),
  basic('bambu-black', 'Black', '#000000', 0.5, [70.627, 80.117, 185.009], [1.468, 1.814, 4.006]),
  basic('bambu-white', 'Jade White', '#ffffff', 1.8, [0, 0, 0], [1.538, 2.151, 2.594]),
  basic('bambu-red', 'Red', '#c12e1f', 1.4, [0.249, 19.371, 23.757], [1.296, 0.922, 1.216]),
  basic('bambu-blue', 'Blue', '#0a2989', 1.2, [11.684, 6.264, 0.72], [0.514, 0.788, 0.873]),
  basic('bambu-green', 'Bambu Green', '#00ae42', 1.5, [7.073, 0.905, 11.075], [0.477, 0.712, 0.981]),
];

export function localizeSpools(filaments: Filament[], lang: 'zh' | 'en'): Filament[] {
  return filaments.map((f) => {
    const name = officialNames.get(f.name)?.[lang];
    return name && name !== f.name ? { ...f, name } : f;
  });
}

export function bambuSpool(line: BambuLine, [code, hex, en, zh]: BambuColor, lang: 'zh' | 'en'): Filament {
  const builtIn = DEFAULT_FILAMENTS.find((f) => f.name === `${line} ${en}`);
  if (builtIn) return localizeSpools([builtIn], lang)[0];
  return {
    id: `bambu-${code}`,
    brand: 'Bambu Lab',
    name: `${line} ${lang === 'zh' ? zh : en}`,
    hex,
    td: typicalTd(hex),
    color: hexToRgb(hex),
  };
}

export const DEFAULT_AMS_PRESET = ['bambu-white', 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'];

export const LEGACY_AMS_PRESET = ['bambu-cyan', 'bambu-magenta', 'bambu-yellow', 'bambu-black'];

export const RETIRED_FILAMENTS = [
  'bambu-trans-blue',
  'bambu-trans-pink',
  'bambu-trans-yellow',
  'polymaker-cyan',
  'polymaker-magenta',
  'polymaker-yellow',
];

export const DEFAULT_BASE = 'bambu-white';
