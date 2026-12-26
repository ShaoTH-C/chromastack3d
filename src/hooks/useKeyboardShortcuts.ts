import { useEffect } from 'react';
import { useAppStore } from '../store/useAppStore';
import { translate } from '../i18n';
import { toast } from '../components/Layout/Toast';

function isEditableTarget(t: EventTarget | null): boolean {
  if (!t || !(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (t.isContentEditable) return true;
  return false;
}

const SHORTCUT_KEYS = ['shortcuts.arrows', 'shortcuts.help'];

export function onShortcutKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || isEditableTarget(e.target) || e.isComposing) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.querySelector('[aria-modal="true"]')) return;

  const store = useAppStore.getState();

  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (store.mode !== 'swatch' || e.target !== document.body) return;
    // a new target drops the hand edits
    if (store.manualLayers) return;
    const recents = store.recentTargets;
    if (recents.length === 0) return;
    const current = store.targetHex.toLowerCase();
    const idx = recents.findIndex((h) => h.toLowerCase() === current);
    const step = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx =
      idx === -1
        ? e.key === 'ArrowRight'
          ? 0
          : recents.length - 1
        : (idx + step + recents.length) % recents.length;
    const nextHex = recents[nextIdx];
    if (nextHex) {
      e.preventDefault();
      store.setTargetHex(nextHex);
    }
    return;
  }

  if (e.key === '?') {
    e.preventDefault();
    const lang = store.lang;
    const lines = SHORTCUT_KEYS.map((k) => `  ${translate(lang, k)}`);
    toast([translate(lang, 'shortcuts.title'), ...lines].join('\n'), {
      variant: 'info',
      duration: 4500,
    });
  }
}

export function useKeyboardShortcuts(): void {
  useEffect(() => {
    document.addEventListener('keydown', onShortcutKey);
    return () => document.removeEventListener('keydown', onShortcutKey);
  }, []);
}
