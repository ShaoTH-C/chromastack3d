import { useEffect, useState } from 'react';
import { NAMED_COLORS, loadRal, type NamedEntry } from '../../lib/color/lookup';

let all: NamedEntry[] | null = null;

export function useNamedColors(): NamedEntry[] {
  const [colors, setColors] = useState(all ?? NAMED_COLORS);
  useEffect(() => {
    if (all) return;
    let live = true;
    loadRal().then(
      (ral) => {
        all ??= [...NAMED_COLORS, ...ral];
        if (live) setColors(all);
      },
      // offline, the names on hand still work
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return colors;
}
