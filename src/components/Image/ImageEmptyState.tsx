import { ImageUp } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { touchScreen } from '../../hooks/useDialogFocus';
import { SAMPLE_DRAG } from '../../hooks/useFileDrop';
import { loadSampleImage } from '../../hooks/useImagePipeline';
import { PrintSizeControls } from '../Export/PrintSizeControls';
import { SAMPLES } from './samples';
import { ImageDropZone, ImageStatusLine } from './UploadCard';

export function ImageEmptyState() {
  const t = useT();
  const busy = useAppStore((s) => s.imageStatus === 'decoding');
  const hasImage = useAppStore((s) => s.sourceImage !== null);

  return (
    <div className="card">
      <ImageDropZone className="min-h-[220px] sm:min-h-[300px] px-4 py-8">
        <ImageUp className="h-9 w-9 text-ink-300 mb-3" strokeWidth={1.5} />
        <div className="text-sm text-ink-100">{t(touchScreen() ? 'upload.choose' : 'upload.dragDrop')}</div>
        <div className="text-[11px] text-ink-400 mt-1">{t('upload.formats')}</div>
      </ImageDropZone>

      <div className="mt-3 min-h-[20px] space-y-2">
        <ImageStatusLine />
        {hasImage && <PrintSizeControls />}
      </div>

      <div className="mt-2">
        <h2 className="text-xs text-ink-300">{t('empty.samples')}</h2>
        <div className="mt-2 grid grid-cols-4 gap-2 sm:gap-3">
          {SAMPLES.map(({ name, url, thumb }) => (
            <button
              key={name}
              type="button"
              disabled={busy}
              onClick={() => void loadSampleImage(url, t(name))}
              onDragStart={(e) => e.dataTransfer.setData(SAMPLE_DRAG, name)}
              className="group min-w-0 text-center text-[11px] text-ink-300 hover:text-ink-100 disabled:opacity-50"
            >
              <img
                src={thumb}
                alt=""
                width={300}
                height={200}
                className="w-full rounded-lg ring-1 ring-white/10 transition group-hover:ring-accent-c"
              />
              <span className="mt-1.5 block truncate">{t(name)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
