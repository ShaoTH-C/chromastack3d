export const MAX_GRID_CELLS = 1024;

export function gridSize(
  physicalWidth: number,
  physicalHeight: number,
  pitch: number,
): { width: number; height: number; cellMm: number } {
  const long = Math.max(physicalWidth, physicalHeight);
  const fine = pitch / 2;
  const cell = long / fine > MAX_GRID_CELLS ? long / MAX_GRID_CELLS : fine;
  const width = Math.max(1, Math.min(MAX_GRID_CELLS, Math.round(physicalWidth / cell)));
  const height = Math.max(1, Math.min(MAX_GRID_CELLS, Math.round(physicalHeight / cell)));
  return { width, height, cellMm: Math.sqrt((physicalWidth / width) * (physicalHeight / height)) };
}

export function minRegionCells(minRegionMm2: number, cellMm: number): number {
  return Math.max(2, Math.ceil(minRegionMm2 / (cellMm * cellMm) - 1e-9));
}
