import { describe, expect, it } from 'vitest';
import { wrapTab } from '../useDialogFocus';

describe('wrapTab', () => {
  it('leaves moves between controls to the browser', () => {
    expect(wrapTab(4, 1, false)).toBeNull();
    expect(wrapTab(4, 1, true)).toBeNull();
    expect(wrapTab(4, 0, false)).toBeNull();
    expect(wrapTab(4, 3, true)).toBeNull();
  });

  it('wraps at both ends', () => {
    expect(wrapTab(4, 3, false)).toBe(0);
    expect(wrapTab(4, 0, true)).toBe(3);
  });

  it('pulls focus back in when it sits outside the dialog', () => {
    expect(wrapTab(4, -1, false)).toBe(0);
    expect(wrapTab(4, -1, true)).toBe(3);
  });

  it('stays on a lone control', () => {
    expect(wrapTab(1, 0, false)).toBe(0);
    expect(wrapTab(1, 0, true)).toBe(0);
  });
});
