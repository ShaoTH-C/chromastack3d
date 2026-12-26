import { useAppStore } from '../store/useAppStore';
import { app } from './app';
import { calibration } from './calibration';
import { color } from './color';
import { filaments } from './filaments';
import { image } from './image';
import { mesh } from './mesh';
import { print } from './print';

export type Lang = 'zh' | 'en';
export type Strings = Record<Lang, Record<string, string>>;

export const PACKS = { app, calibration, color, filaments, image, mesh, print };

const all = Object.values(PACKS);
const dict: Strings = {
  zh: Object.assign({}, ...all.map((p) => p.zh)),
  en: Object.assign({}, ...all.map((p) => p.en)),
};

export function translate(lang: Lang, key: string): string {
  return dict[lang][key] ?? dict.zh[key] ?? key;
}

export function useT(): (key: string) => string {
  const lang = useAppStore((s) => s.lang);
  return (key: string) => translate(lang, key);
}
