import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { AppShell } from './components/Layout/AppShell';
import { DropHint } from './components/Layout/DropHint';
import { ErrorBoundary } from './components/Layout/ErrorBoundary';
import ToastContainer, { toast } from './components/Layout/Toast';
import { ImageEmptyState } from './components/Image/ImageEmptyState';
import { ImagePrintCard } from './components/Image/ImagePrintCard';
import { UploadCard } from './components/Image/UploadCard';
import { AMSPanel } from './components/Filaments/AMSPanel';
import { PrintSettingsCard } from './components/Filaments/PrintSettingsCard';
import { SavedRecipesCard } from './components/Recipe/SavedRecipesCard';
import { useSolver } from './hooks/useSolver';
import { useBatchSolver } from './hooks/useBatchSolver';
import { useMeshSolver } from './hooks/useMeshSolver';
import { useImagePipeline } from './hooks/useImagePipeline';
import { useOpenWork } from './hooks/useOpenWork';
import { useShareUrlOnMount } from './hooks/useShareUrl';
import { useTheme } from './hooks/useTheme';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useAppStore, type PersistNotice } from './store/useAppStore';
import { translate, useT } from './i18n';

const named = <K extends string>(p: Promise<Record<K, ComponentType>>, k: K) =>
  p.then((m) => ({ default: m[k] }));
const CalibrationDialog = lazy(() =>
  import('./components/Calibration/CalibrationDialog').then((m) => ({ default: m.CalibrationDialog })),
);
const TargetColorCard = lazy(() =>
  named(import('./components/TargetColor/TargetColorCard'), 'TargetColorCard'),
);
const ResultCard = lazy(() => named(import('./components/Recipe/ResultCard'), 'ResultCard'));
const RecipeCard = lazy(() => named(import('./components/Recipe/RecipeCard'), 'RecipeCard'));
const SwatchPrintCard = lazy(() =>
  named(import('./components/Recipe/SwatchPrintCard'), 'SwatchPrintCard'),
);
const ImagePreviewCard = lazy(() =>
  named(import('./components/Image/ImagePreviewCard'), 'ImagePreviewCard'),
);
const ImageColorsCard = lazy(() =>
  named(import('./components/Image/ImageColorsCard'), 'ImageColorsCard'),
);
const MeshUploadCard = lazy(() => named(import('./components/Mesh/MeshUploadCard'), 'MeshUploadCard'));
const MeshStatusCard = lazy(() => named(import('./components/Mesh/MeshUploadCard'), 'MeshStatusCard'));
const MeshEmptyState = lazy(() => named(import('./components/Mesh/MeshEmptyState'), 'MeshEmptyState'));
const MeshPreview3D = lazy(() => named(import('./components/Mesh/MeshPreview3D'), 'MeshPreview3D'));
const MeshColorsCard = lazy(() => named(import('./components/Mesh/MeshColorsCard'), 'MeshColorsCard'));
const MeshPrintCard = lazy(() => named(import('./components/Mesh/MeshPrintCard'), 'MeshPrintCard'));

function PreviewFallback({ label = 'preview.loading' }: { label?: string }) {
  const t = useT();
  return (
    <div className="card h-[260px] sm:h-[340px] lg:h-[420px] flex items-center justify-center text-ink-400 text-xs">
      <div className="flex flex-col items-center gap-3" role="status">
        <div className="h-1 w-24 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full w-1/3 bg-accent-c animate-pulse" />
        </div>
        {t(label)}
      </div>
    </div>
  );
}

const FAILED: PersistNotice[] = ['saveFailed', 'pictureFailed'];

function usePersistNotice() {
  const t = useT();
  const notice = useAppStore((s) => s.persistNotice);
  useEffect(() => {
    if (!notice) return;
    for (const n of notice) {
      toast(t(`persist.notice.${n}`), { variant: FAILED.includes(n) ? 'warn' : 'info', duration: 8000 });
    }
    useAppStore.getState().clearPersistNotice();
  }, [notice, t]);
}

function useDocumentLang() {
  const lang = useAppStore((s) => s.lang);
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = `ChromaStack3D · ${translate(lang, 'shell.title')}`;
  }, [lang]);
}

export default function App() {
  useDocumentLang();
  useShareUrlOnMount();
  useTheme();
  useKeyboardShortcuts();
  useSolver();
  useBatchSolver();
  useMeshSolver();
  useImagePipeline();
  usePersistNotice();
  useOpenWork();
  const [calibrating, setCalibrating] = useState(false);
  const openCalibration = () => setCalibrating(true);
  const mode = useAppStore((s) => s.mode);
  const advancedMode = useAppStore((s) => s.advancedMode);
  const gridReady = useAppStore((s) => s.quantized !== null);
  const needsImage = useAppStore((s) => !s.quantized && (!s.sourceImage || s.imageStatus === 'error'));
  const hasMesh = useAppStore((s) => s.mesh !== null);
  const restoring = useAppStore((s) => !s.restored[s.mode === 'mesh' ? 'model' : 'picture']);

  return (
    <>
      <ToastContainer />
      <DropHint />
      <AppShell
        onCalibrate={openCalibration}
        input={
          <>
            <ErrorBoundary key={mode}>
              <Suspense fallback={null}>
                {mode === 'swatch' ? <TargetColorCard /> : mode === 'image' ? <UploadCard /> : <MeshUploadCard />}
              </Suspense>
            </ErrorBoundary>
            <AMSPanel onCalibrate={openCalibration} />
          </>
        }
        preview={
          <>
            {mode === 'swatch' && (
              <ErrorBoundary key="swatch">
                <Suspense fallback={<PreviewFallback />}>
                  <ResultCard />
                  <RecipeCard />
                </Suspense>
              </ErrorBoundary>
            )}
            {mode === 'image' && (
              <ErrorBoundary key={needsImage ? 'image-empty' : 'image-result'}>
                <Suspense fallback={<PreviewFallback />}>
                  {needsImage && restoring ? (
                    <PreviewFallback />
                  ) : needsImage ? (
                    <ImageEmptyState />
                  ) : gridReady ? (
                    <>
                      <ImagePreviewCard />
                      <ImageColorsCard />
                    </>
                  ) : (
                    <PreviewFallback label="upload.preparing" />
                  )}
                </Suspense>
              </ErrorBoundary>
            )}
            {mode === 'mesh' && (
              <ErrorBoundary key={hasMesh ? 'mesh' : 'mesh-empty'}>
                <Suspense fallback={<PreviewFallback />}>
                  {hasMesh ? (
                    <>
                      <MeshStatusCard />
                      <MeshPreview3D />
                      <MeshColorsCard />
                    </>
                  ) : restoring ? (
                    <PreviewFallback />
                  ) : (
                    <MeshEmptyState />
                  )}
                </Suspense>
              </ErrorBoundary>
            )}
          </>
        }
        print={
          <>
            <ErrorBoundary key={`${mode}-print`}>
              <Suspense fallback={null}>
                {mode === 'swatch' ? <SwatchPrintCard /> : mode === 'image' ? <ImagePrintCard /> : <MeshPrintCard />}
              </Suspense>
            </ErrorBoundary>
            {advancedMode && <PrintSettingsCard />}
            {mode !== 'mesh' && <SavedRecipesCard />}
          </>
        }
      />
      {calibrating && (
        <Suspense fallback={null}>
          <CalibrationDialog onClose={() => setCalibrating(false)} />
        </Suspense>
      )}
    </>
  );
}
