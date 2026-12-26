import { useRef, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../../hooks/useDialogFocus';

interface Props {
  label?: string;
  labelledBy?: string;
  className?: string;
  high?: boolean;
  keepOpen?: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ label, labelledBy, className = '', high = false, keepOpen = false, onClose, children }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useDialogFocus(panel, true, onClose);
  // React also sends the events of nested dialogs here
  const onBackdrop = (e: SyntheticEvent) => {
    const at = e.target as Node;
    return e.currentTarget.contains(at) && !panel.current?.contains(at);
  };
  return createPortal(
    <div
      className="dialog fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-black/50 backdrop-blur-sm"
      onPointerDown={(e) => {
        pressed.current = onBackdrop(e);
      }}
      onClick={(e) => {
        if (!keepOpen && pressed.current && onBackdrop(e)) onClose();
      }}
    >
      <div className={`min-h-full flex justify-center p-3 sm:p-4 ${high ? 'items-start sm:pt-[min(6rem,8dvh)]' : 'items-center'}`}>
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          aria-labelledby={labelledBy}
          tabIndex={-1}
          className={`card outline-none ${className}`}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
