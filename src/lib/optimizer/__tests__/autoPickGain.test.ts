import { describe, expect, it } from 'vitest';
import { judgePick, worthHint } from '../autoPickGain';

const CMY = ['white', 'cyan', 'magenta', 'yellow'];
const CMK = ['white', 'cyan', 'magenta', 'black'];

const scored = (amsSlots: (string | null)[], meanDeltaE: number, maxDeltaE = 10) => ({
  amsSlots,
  meanDeltaE,
  maxDeltaE,
});

describe('judgePick', () => {
  it.each([
    [3.2531, 10.56, 3.2328, 12.22, 'keep'],
    [3.25, 10.56, 3.19, 12.22, 'nearTie'],
    [3.51, 8.13, 2.8, 9.15, 'better'],
    [9.22, 18.45, 7.98, 16.53, 'better'],
    [2.05, 5.51, 1.32, 5.06, 'better'],
    [4.4403, 15.84, 3.4526, 20.57, 'worseMax'],
    [26.8, 38, 9.5, 47, 'better'],
    [2.9, 8, 6.13, 14, 'keep'],
  ] as const)('%f / %f against %f / %f: %s', (mean, max, bestMean, bestMax, verdict) => {
    expect(judgePick(scored(CMY, mean, max), scored(CMK, bestMean, bestMax))).toBe(verdict);
  });

  it('asks for half a ΔE, or 5 % when the match is poor', () => {
    expect(judgePick(scored(CMY, 3), scored(CMK, 2.51))).toBe('nearTie');
    expect(judgePick(scored(CMY, 3), scored(CMK, 2.49))).toBe('better');
    expect(judgePick(scored(CMY, 20), scored(CMK, 19.2))).toBe('nearTie');
    expect(judgePick(scored(CMY, 20), scored(CMK, 18.9))).toBe('better');
  });

  it('keeps the AMS when the gain would print as 0.0', () => {
    expect(judgePick(scored(CMY, 3.4), scored(CMK, 3.351))).toBe('keep');
    expect(judgePick(scored(CMY, 3.4), scored(CMK, 3.349))).toBe('nearTie');
  });

  it('never swaps to the spools that are already in', () => {
    expect(judgePick(scored(CMY, 9), scored([...CMY].reverse(), 5))).toBe('keep');
    expect(judgePick(scored([...CMY.slice(0, 3), null], 9), scored(CMY.slice(0, 3), 5))).toBe('keep');
  });

  it('only speaks up unasked for a clear step', () => {
    expect(worthHint(scored(CMY, 26.8), scored(CMK, 9.5))).toBe(true);
    expect(worthHint(scored(CMY, 6.52), scored(CMK, 6.17))).toBe(false);
    expect(worthHint(scored(CMY, 1.9), scored(CMK, 1.1))).toBe(false);
    expect(worthHint(scored(CMY, 4.4, 15), scored(CMK, 3.3, 20))).toBe(false);
  });

  it('takes anything over an empty AMS', () => {
    expect(judgePick(null, scored(CMY, 30, 60))).toBe('better');
  });
});
