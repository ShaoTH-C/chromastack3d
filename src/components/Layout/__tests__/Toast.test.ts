import { beforeEach, describe, expect, it } from 'vitest';
import { toast, toastDuration, useToastStore } from '../Toast';

const shown = () => useToastStore.getState().items;

beforeEach(() => useToastStore.setState({ items: [] }));

describe('toasts', () => {
  it('errors stay at least 8 s, the rest 4 to 5 s unless asked', () => {
    expect(toastDuration({ variant: 'error' })).toBe(8000);
    expect(toastDuration({ variant: 'error', duration: 3000 })).toBe(8000);
    expect(toastDuration({ variant: 'error', duration: 20000 })).toBe(20000);
    expect(toastDuration()).toBe(4500);
    expect(toastDuration({ variant: 'warn', duration: 6000 })).toBe(6000);
    expect(toastDuration({ action: { label: 'Undo', run: () => {} } })).toBe(8000);
  });

  it('the same line twice is one toast, with a fresh clock', () => {
    toast('failed', { variant: 'error' });
    toast('saved');
    const first = shown()[0].id;
    toast('failed', { variant: 'error' });
    expect(shown().map((t) => t.msg)).toEqual(['saved', 'failed']);
    expect(shown()[1].id).not.toBe(first);
    toast('failed');
    expect(shown()).toHaveLength(3);
  });
});
