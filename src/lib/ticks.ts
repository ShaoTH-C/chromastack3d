export function tickStep(mm: number): number {
  const raw = Math.max(mm, 0.01) / 5;
  const decade = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((k) => k * decade).find((step) => step >= raw * (1 - 1e-9)) ?? 10 * decade;
}

export function ticks(mm: number, step: number): number[] {
  return Array.from({ length: Math.floor(mm / step + 1e-6) + 1 }, (_, i) => Number((i * step).toPrecision(6)));
}
