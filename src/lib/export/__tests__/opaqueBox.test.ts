import { describe, expect, it } from 'vitest';
import { opaqueBox } from '../opaqueBox';

const picture = (rows: string[]) => rows.flatMap((r) => [...r].flatMap((c) => [9, 9, 9, c === '#' ? 255 : 0]));

describe('opaqueBox', () => {
  it('goes around everything that is not transparent', () => {
    expect(opaqueBox(picture(['......', '..#...', '....#.', '......']), 6, 4)).toEqual([2, 1, 3, 2]);
  });

  it('takes the whole picture when it touches all sides', () => {
    expect(opaqueBox(picture(['..#', '#..', '..#']), 3, 3)).toEqual([0, 0, 3, 3]);
  });

  it('is null for an empty picture', () => {
    expect(opaqueBox(picture(['...', '...']), 3, 2)).toBeNull();
  });
});
