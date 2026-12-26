// flat records of x0, x1, y0, y1, value
export function cellRects(W: number, H: number, cells: ArrayLike<number>): number[] {
  const rows = runs(cells, W, H, 1, W);
  const cols = runs(cells, H, W, W, 1);
  const region = regions(cells, W, H);
  const surplus = new Int32Array(W * H);
  for (let r = 0; r < rows.length; r += 5) surplus[region[rows[r + 4]]]++;
  for (let r = 0; r < cols.length; r += 5) surplus[region[cols[r + 4]]]--;

  const out: number[] = [];
  for (let r = 0; r < rows.length; r += 5) {
    const first = rows[r + 4];
    if (surplus[region[first]] <= 0) {
      out.push(rows[r], rows[r + 1], rows[r + 2], rows[r + 3], cells[first]);
    }
  }
  for (let r = 0; r < cols.length; r += 5) {
    const first = cols[r + 4];
    if (surplus[region[first]] > 0) {
      out.push(cols[r + 2], cols[r + 3], cols[r], cols[r + 1], cells[first]);
    }
  }
  return out;
}

function runs(
  cells: ArrayLike<number>,
  length: number,
  lines: number,
  step: number,
  stride: number,
): number[] {
  const out: number[] = [];
  const latest = new Int32Array(length).fill(-1);
  for (let line = 0; line < lines; line++) {
    const origin = line * stride;
    let a = 0;
    while (a < length) {
      const first = origin + a * step;
      const value = cells[first];
      let b = a + 1;
      while (b < length && cells[origin + b * step] === value) b++;
      if (value !== 0) {
        const r = latest[a];
        if (r >= 0 && out[r + 1] === b && out[r + 3] === line && cells[out[r + 4]] === value) {
          out[r + 3] = line + 1;
        } else {
          latest[a] = out.length;
          out.push(a, b, line, line + 1, first);
        }
      }
      a = b;
    }
  }
  return out;
}

function regions(cells: ArrayLike<number>, W: number, H: number): Int32Array {
  const label = new Int32Array(W * H);
  const root = (i: number) => {
    while (label[i] !== i) i = label[i] = label[label[i]];
    return i;
  };
  for (let i = 0; i < label.length; i++) {
    label[i] = i % W > 0 && cells[i - 1] === cells[i] ? label[i - 1] : i;
    if (i >= W && cells[i - W] === cells[i]) {
      const a = root(i);
      const b = root(i - W);
      label[Math.max(a, b)] = Math.min(a, b);
    }
  }
  for (let i = 0; i < label.length; i++) label[i] = label[label[i]];
  return label;
}
