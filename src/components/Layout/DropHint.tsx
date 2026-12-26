import { Upload } from 'lucide-react';
import { useFileDrop } from '../../hooks/useFileDrop';
import { useT } from '../../i18n';

export function DropHint() {
  const t = useT();
  const over = useFileDrop();
  if (!over) return null;
  return (
    <div className="fixed inset-0 z-[90] pointer-events-none flex items-end justify-center pb-24 bg-accent-c/5 ring-2 ring-inset ring-accent-c/40">
      <div className="card-tight flex items-center gap-2 text-xs text-ink-100">
        <Upload className="h-4 w-4 text-accent-c" />
        {t('drop.hint')}
      </div>
    </div>
  );
}
