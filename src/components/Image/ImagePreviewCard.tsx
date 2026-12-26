import { lazy, Suspense, useState } from 'react';
import { Eye, Loader2 } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { Choice } from '../ui/controls';
import { PaletteHint } from './PaletteHint';
import { PredictedPreview } from './PredictedPreview';
import { ImageStatusLine } from './UploadCard';

const HeightMapPreview3D = lazy(() => import('./HeightMapPreview3D'));

function ImageErrorCard() {
  const failed = useAppStore((s) => s.imageStatus === 'error');
  if (!failed) return null;
  return (
    <div className="card-tight lg:hidden">
      <ImageStatusLine />
    </div>
  );
}

export function ImagePreviewCard() {
  const t = useT();
  const bins = useAppStore((s) => s.quantized?.bins);
  const [view, setView] = useState<'compare' | '3d'>('compare');
  return (
    <>
      <ImageErrorCard />
      <div className="card">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
          <Eye className="h-4 w-4 text-accent-c" />
          <h2 className="h-section">{t('preview.title')}</h2>
          <div className="ml-auto">
            <Choice
              label={t('preview.title')}
              hideLabel
              value={view}
              options={[
                { value: 'compare', text: t('preview.compare') },
                { value: '3d', text: t('preview.3d') },
              ]}
              onChange={setView}
            />
          </div>
        </div>
        {view === 'compare' ? (
          <PredictedPreview />
        ) : (
          <Suspense
            fallback={
              <div className="h-[280px] sm:h-[360px] lg:h-[440px] max-h-[62svh] flex items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-ink-400" />
              </div>
            }
          >
            <HeightMapPreview3D />
          </Suspense>
        )}
        {bins && <PaletteHint bins={bins} className="mt-3" />}
      </div>
    </>
  );
}

export default ImagePreviewCard;
