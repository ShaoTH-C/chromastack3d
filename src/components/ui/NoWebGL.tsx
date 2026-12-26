import { useEffect } from 'react';
import { MonitorX } from 'lucide-react';
import { useT } from '../../i18n';

export function NoWebGL({ onShow }: { onShow?: (shown: boolean) => void }) {
  const t = useT();
  useEffect(() => {
    onShow?.(true);
    return () => onShow?.(false);
  }, [onShow]);
  return (
    <div className="h-full flex flex-col items-center justify-center gap-2 px-6 text-center" role="status">
      <MonitorX className="h-6 w-6 text-ink-400" />
      <div className="text-sm text-ink-100">{t('error.webgl.title')}</div>
      <p className="text-xs text-ink-400 max-w-sm leading-relaxed">{t('error.webgl.body')}</p>
    </div>
  );
}
