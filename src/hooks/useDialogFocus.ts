import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const openPanels: HTMLElement[] = [];

export const dialogOpen = () => openPanels.length > 0;

function controlsIn(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.tabIndex >= 0 && el.getClientRects().length > 0,
  );
}

export function wrapTab(count: number, active: number, back: boolean): number | null {
  if (active >= 0 && active !== (back ? 0 : count - 1)) return null;
  return back ? count - 1 : 0;
}

export const touchScreen = () => window.matchMedia('(pointer: coarse)').matches;

export function useDialogFocus(
  ref: RefObject<HTMLElement>,
  open: boolean,
  onClose?: () => void,
): void {
  const latest = useRef({ open, onClose });
  latest.current = { open, onClose };
  // autoFocus moves the focus before effects run
  const opener = useRef<Element | null>(null);
  if (!open) opener.current = null;
  else opener.current ??= document.activeElement;

  useEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;
    const from = opener.current;
    openPanels.push(panel);
    if (!panel.contains(document.activeElement)) {
      const first = panel.querySelector<HTMLElement>('[data-autofocus]') ?? controlsIn(panel)[0];
      (touchScreen() ? panel : (first ?? panel)).focus({ preventScroll: true });
    }

    const onKey = (e: KeyboardEvent) => {
      if (openPanels[openPanels.length - 1] !== panel || e.isComposing) return;
      if (e.key === 'Escape') {
        if (!e.defaultPrevented) latest.current.onClose?.();
      } else if (e.key === 'Tab') {
        const controls = controlsIn(panel);
        const active = controls.indexOf(document.activeElement as HTMLElement);
        const to = wrapTab(controls.length, active, e.shiftKey);
        if (to === null) return;
        e.preventDefault();
        controls[to]?.focus();
      }
    };
    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('keydown', onKey);
      openPanels.splice(openPanels.indexOf(panel), 1);
      // StrictMode runs this with the dialog still open
      if (latest.current.open && panel.isConnected) return;
      if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
    };
  }, [ref, open]);
}
