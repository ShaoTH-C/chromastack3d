import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onShortcutKey } from '../useKeyboardShortcuts';
import { useToastStore } from '../../components/Layout/Toast';
import { useAppStore } from '../../store/useAppStore';

class FakeElement {}

const body = new FakeElement();
let dialog: object | null = null;

function press(key: string, extra: Record<string, unknown> = {}) {
  const e = { key, target: body, preventDefault: vi.fn(), ...extra };
  onShortcutKey(e as unknown as KeyboardEvent);
  return e;
}

const target = () => useAppStore.getState().targetHex;
const mode = () => useAppStore.getState().mode;

beforeEach(() => {
  dialog = null;
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('document', { body, querySelector: () => dialog });
  useAppStore.setState({
    mode: 'swatch',
    targetHex: '#111111',
    recentTargets: ['#111111', '#222222', '#333333'],
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('arrow keys', () => {
  it('walk the recent targets in swatch mode', () => {
    press('ArrowRight');
    expect(target()).toBe('#222222');
    press('ArrowLeft');
    press('ArrowLeft');
    expect(target()).toBe('#333333');
  });

  it('leave the target alone in the other modes', () => {
    for (const m of ['image', 'mesh'] as const) {
      useAppStore.setState({ mode: m });
      const e = press('ArrowRight');
      expect(target()).toBe('#111111');
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
  });

  it('only act with the focus on the page itself', () => {
    press('ArrowRight', { target: new FakeElement() });
    press('ArrowRight', { defaultPrevented: true });
    press('ArrowRight', { altKey: true });
    expect(target()).toBe('#111111');
  });

  it('never throw hand-edited layers away', () => {
    const layers = [{ filamentId: 'bambu-cyan', thickness: 0.16 }];
    useAppStore.setState({ manualLayers: layers });
    press('ArrowRight');
    expect(target()).toBe('#111111');
    expect(useAppStore.getState().manualLayers).toBe(layers);
  });
});

describe('space', () => {
  it('is left to the browser and the focused control', () => {
    const e = press(' ', { code: 'Space' });
    expect(mode()).toBe('swatch');
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
});

describe('the list of shortcuts', () => {
  it('comes up on ?, from anywhere but a text field', () => {
    useToastStore.setState({ items: [] });
    press('?', { target: new FakeElement() });
    expect(useToastStore.getState().items).toHaveLength(1);
  });
});

describe('open dialog', () => {
  it('mutes every shortcut', () => {
    dialog = {};
    useToastStore.setState({ items: [] });
    press('ArrowRight');
    press('?');
    expect(target()).toBe('#111111');
    expect(useToastStore.getState().items).toHaveLength(0);
  });
});
