import { describe, it, expect, afterEach, vi } from 'vitest';
import { clipboardImageFile, isTextEntry, readClipboardImage } from '../clipboard';

// navigator isn't writable in node
function installNavigator(value: unknown): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value,
    configurable: true,
    writable: true,
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(globalThis, 'navigator', descriptor);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  };
}

let restore: (() => void) | null = null;
afterEach(() => {
  if (restore) restore();
  restore = null;
});

describe('readClipboardImage', () => {
  it('returns null when navigator.clipboard is unavailable', async () => {
    restore = installNavigator({});
    expect(await readClipboardImage()).toBeNull();
  });

  it('returns null when navigator.clipboard.read is unavailable', async () => {
    restore = installNavigator({ clipboard: {} });
    expect(await readClipboardImage()).toBeNull();
  });

  it('returns null when read() throws (permission denied)', async () => {
    restore = installNavigator({
      clipboard: {
        read: vi.fn().mockRejectedValue(new Error('Denied')),
      },
    });
    expect(await readClipboardImage()).toBeNull();
  });

  it('returns null when clipboard items contain no image', async () => {
    const fakeItem = {
      types: ['text/plain'],
      getType: vi.fn().mockResolvedValue(new Blob(['hello'], { type: 'text/plain' })),
    };
    restore = installNavigator({
      clipboard: {
        read: vi.fn().mockResolvedValue([fakeItem]),
      },
    });
    expect(await readClipboardImage()).toBeNull();
  });

  it('returns null when clipboard read returns empty array', async () => {
    restore = installNavigator({
      clipboard: {
        read: vi.fn().mockResolvedValue([]),
      },
    });
    expect(await readClipboardImage()).toBeNull();
  });

  it('returns the first readable image blob', async () => {
    const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const broken = { types: ['image/jpeg'], getType: vi.fn().mockRejectedValue(new Error('gone')) };
    const good = { types: ['text/html', 'image/png'], getType: vi.fn().mockResolvedValue(png) };
    restore = installNavigator({
      clipboard: {
        read: vi.fn().mockResolvedValue([broken, good]),
      },
    });
    expect(await readClipboardImage()).toBe(png);
    expect(good.getType).toHaveBeenCalledWith('image/png');
  });
});

describe('clipboardImageFile', () => {
  const item = (kind: string, type: string, file: File | null) => ({ kind, type, getAsFile: () => file });

  it('picks the first image file', () => {
    const shot = new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' });
    const items = [item('string', 'text/plain', null), item('file', 'image/png', shot)];
    expect(clipboardImageFile({ items } as unknown as DataTransfer)).toBe(shot);
  });

  it('returns null without an image', () => {
    const doc = new File(['x'], 'a.txt', { type: 'text/plain' });
    expect(clipboardImageFile({ items: [item('file', 'text/plain', doc)] } as unknown as DataTransfer)).toBeNull();
    expect(clipboardImageFile(null)).toBeNull();
  });
});

describe('isTextEntry', () => {
  const el = (props: object) => props as unknown as EventTarget;

  it('lets text fields, textareas and contenteditable keep their paste', () => {
    expect(isTextEntry(el({ tagName: 'INPUT' }))).toBe(true);
    for (const type of ['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number']) {
      expect(isTextEntry(el({ tagName: 'INPUT', type })), type).toBe(true);
    }
    expect(isTextEntry(el({ tagName: 'TEXTAREA', type: 'textarea' }))).toBe(true);
    expect(isTextEntry(el({ tagName: 'DIV', isContentEditable: true }))).toBe(true);
  });

  it('hands the paste over from sliders, checkboxes and buttons', () => {
    for (const type of ['range', 'checkbox', 'radio', 'file', 'color', 'button', 'submit', 'reset', 'image', 'hidden']) {
      expect(isTextEntry(el({ tagName: 'INPUT', type, isContentEditable: false })), type).toBe(false);
    }
    expect(isTextEntry(el({ tagName: 'BUTTON', type: 'button', isContentEditable: false }))).toBe(false);
    expect(isTextEntry(el({ tagName: 'BODY', isContentEditable: false }))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});
