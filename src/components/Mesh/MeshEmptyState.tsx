import { Box, Shapes } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { touchScreen } from '../../hooks/useDialogFocus';
import { loadSampleModel } from './meshActions';
import { MeshDropZone, MeshStatusLine } from './MeshUploadCard';

export function MeshEmptyState() {
  const t = useT();
  const busy = useAppStore((s) => s.meshLoading);
  return (
    <div className="card">
      <MeshDropZone className="min-h-[220px] sm:min-h-[300px] px-4 py-8">
        <Box className="h-9 w-9 text-ink-300 mb-3" strokeWidth={1.5} />
        <div className="text-sm text-ink-100">{t(touchScreen() ? 'mesh.choose' : 'mesh.drop')}</div>
        <div className="text-[11px] text-ink-400 mt-1">{t('mesh.formats')}</div>
      </MeshDropZone>

      <div className="mt-3 min-h-[20px]">
        <MeshStatusLine />
      </div>

      <div className="mt-2 flex justify-center">
        <button type="button" className="btn" disabled={busy} onClick={() => void loadSampleModel()}>
          <Shapes className="h-4 w-4 text-accent-c" />
          {t('mesh.sample')}
        </button>
      </div>
    </div>
  );
}

export default MeshEmptyState;
