import { useRef, useState, type ReactNode } from 'react';
import { Box, ImageUp, Loader2, Shapes, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useT } from '../../i18n';
import { touchScreen } from '../../hooks/useDialogFocus';
import { findPrinter } from '../../lib/export/bambuProject';
import { solveMeshAgain } from '../../hooks/useMeshSolver';
import { maxHeightMm, minHeightMm, reorient } from '../../lib/mesh/loadModel';
import { pickedFiles } from '../../hooks/droppedFiles';
import { pictureTurn } from '../../lib/mesh/turnPicture';
import { MmInput } from '../Export/PrintSizeControls';
import { toast } from '../Layout/Toast';
import { Choice, Slider } from '../ui/controls';
import { CornerButton } from '../ui/CornerButton';
import { loadModelFiles, loadSampleModel, loadWrapImage, MODEL_ACCEPT, removeModel } from './meshActions';

export function MeshDropZone({ className = '', children }: { className?: string; children: ReactNode }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <>
      <div
        role="button"
        tabIndex={0}
        aria-label={t('mesh.drop')}
        onClick={(e) => e.detail < 2 && input.current?.click()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          input.current?.click();
        }}
        onDragOver={(e) => setOver(e.dataTransfer.types.includes('Files'))}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={() => setOver(false)}
        className={[
          'rounded-xl border-2 border-dashed transition-colors cursor-pointer',
          'flex flex-col items-center justify-center text-center',
          over
            ? 'border-accent-c/60 bg-accent-c/10'
            : 'border-white/10 bg-ink-900/30 hover:border-white/30 hover:bg-ink-900/50',
          className,
        ].join(' ')}
      >
        {children}
      </div>
      <input
        ref={input}
        type="file"
        accept={MODEL_ACCEPT}
        multiple
        className="hidden"
        onChange={(e) => {
          void loadModelFiles(pickedFiles(e.target.files));
          e.target.value = '';
        }}
      />
    </>
  );
}

export function MeshStatusLine() {
  const t = useT();
  const loading = useAppStore((s) => s.meshLoading);
  const error = useAppStore((s) => s.meshError);
  const notices = useAppStore((s) => s.meshNotices);
  const failed = useAppStore((s) => s.meshFailed);
  if (error) {
    const [key, name = ''] = error.split('|');
    return (
      <div role="alert" className="text-xs text-rose-400 break-words">
        {t(key).replace('{name}', name)}
      </div>
    );
  }
  if (loading) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-ink-300" aria-live="polite">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-c" />
        {t('mesh.loading')}
      </div>
    );
  }
  if (failed) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-rose-400">
        {t('solver.meshFailed')}
        <button type="button" className="btn !py-1 !px-2 !text-[11px]" onClick={solveMeshAgain}>
          {t('mesh.retry')}
        </button>
      </div>
    );
  }
  if (!notices?.length) return null;
  return (
    <div role="status" className="space-y-1 text-xs text-amber-300 break-words">
      {notices.map((n) => (
        <div key={n.key}>{t(n.key).replace('{name}', n.name ?? '')}</div>
      ))}
    </div>
  );
}

export function MeshStatusCard() {
  const shown = useAppStore((s) => s.meshLoading || s.meshFailed || s.meshError !== null || s.meshNotices.length > 0);
  if (!shown) return null;
  return (
    <div className="card-tight lg:hidden">
      <MeshStatusLine />
    </div>
  );
}

export function MeshUploadCard() {
  const t = useT();
  const imageInput = useRef<HTMLInputElement>(null);
  const mesh = useAppStore((s) => s.mesh);
  const kind = useAppStore((s) => s.meshColorKind);
  const solidHex = useAppStore((s) => s.meshSolidHex);
  const image = useAppStore((s) => s.meshImage);
  const mapping = useAppStore((s) => s.meshMapping);
  const turn = useAppStore((s) => pictureTurn(s.meshMapping, s.meshImageTurn));
  const heightMm = useAppStore((s) => s.meshHeightMm);
  const colors = useAppStore((s) => s.meshColors);
  const loading = useAppStore((s) => s.meshLoading);
  const printer = findPrinter(useAppStore((s) => s.printer));
  const setMesh = useAppStore((s) => s.setMesh);
  const setKind = useAppStore((s) => s.setMeshColorKind);
  const setSolidHex = useAppStore((s) => s.setMeshSolidHex);
  const setMapping = useAppStore((s) => s.setMeshMapping);
  const setTurn = useAppStore((s) => s.setMeshImageTurn);
  const setHeightMm = useAppStore((s) => s.setMeshHeightMm);
  const setColors = useAppStore((s) => s.setMeshColors);
  const shownKind = kind === 'own' && !mesh?.texture ? 'solid' : kind;
  const maxMm = mesh ? maxHeightMm(mesh, printer) : 0;
  const minMm = mesh ? minHeightMm(mesh, heightMm) : 0;

  return (
    <div className={`card ${mesh ? '' : 'lg:hidden'}`}>
      <div className="flex items-center gap-2 mb-4">
        <Box className="h-4 w-4 text-accent-c shrink-0" />
        <h2 className="h-section truncate">{t('mesh.header')}</h2>
      </div>

      <div className="relative">
        <MeshDropZone className={mesh ? 'p-3' : 'min-h-[132px] p-4'}>
          {mesh ? (
            <div className="w-full min-w-0">
              <div className="text-xs text-ink-100 truncate">{t(mesh.source.name)}</div>
              <div className="text-[11px] text-ink-400">{t('mesh.replace')}</div>
            </div>
          ) : (
            <>
              <Box className="h-6 w-6 text-ink-300 mb-2" />
              <div className="text-sm text-ink-100">{t(touchScreen() ? 'mesh.choose' : 'mesh.drop')}</div>
              <div className="text-[11px] text-ink-400 mt-1">{t('mesh.formats')}</div>
            </>
          )}
        </MeshDropZone>
        {mesh && (
          <CornerButton
            label={t('mesh.remove')}
            onClick={() => toast(t('mesh.removed'), { action: { label: t('ams.undo'), run: removeModel() } })}
          >
            <X className="h-3 w-3" />
          </CornerButton>
        )}
      </div>

      {!mesh && (
        <button type="button" className="btn mt-2 w-full" disabled={loading} onClick={() => void loadSampleModel()}>
          <Shapes className="h-4 w-4 text-accent-c" />
          {t('mesh.sample')}
        </button>
      )}

      <div className="mt-2 min-h-[20px]">
        <MeshStatusLine />
      </div>

      {mesh && (
        <div className="mt-2 space-y-4">
          <div className="space-y-2">
            <Choice
              label={t('mesh.color')}
              value={shownKind}
              options={[
                ...(mesh.texture ? [{ value: 'own' as const, text: t('mesh.color.own') }] : []),
                { value: 'image' as const, text: t('mesh.color.image') },
                { value: 'solid' as const, text: t('mesh.color.solid') },
              ]}
              onChange={setKind}
            />
            {shownKind === 'solid' && (
              <label className="flex items-center gap-2 text-xs text-ink-200">
                <input
                  type="color"
                  value={solidHex}
                  onChange={(e) => setSolidHex(e.target.value)}
                  className="h-8 w-10 rounded border border-white/10 bg-transparent p-0.5 cursor-pointer"
                  aria-label={t('mesh.color.solid')}
                />
                <span className="num">{solidHex.toUpperCase()}</span>
              </label>
            )}
            {shownKind === 'image' && (
              <>
                <button
                  type="button"
                  className="btn w-full justify-start min-w-0"
                  onClick={() => imageInput.current?.click()}
                >
                  <ImageUp className="h-4 w-4 shrink-0 text-accent-c" />
                  <span className="truncate">{image ? image.name : t('mesh.image.pick')}</span>
                </button>
                <input
                  ref={imageInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    void loadWrapImage(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                {image && (
                  <Choice
                    label={t('mesh.map')}
                    value={mapping}
                    options={[
                      { value: 'cylindrical', text: t('mesh.map.cylindrical') },
                      { value: 'spherical', text: t('mesh.map.spherical') },
                      { value: 'topDown', text: t('mesh.map.topDown') },
                      ...(mesh.uv && !mesh.packed ? [{ value: 'uv' as const, text: t('mesh.map.uv') }] : []),
                    ]}
                    onChange={setMapping}
                  />
                )}
                {image && mapping !== 'uv' && (
                  <Slider
                    label={t('mesh.turn')}
                    value={turn}
                    text={`${turn}°`}
                    min={0}
                    max={mapping === 'topDown' ? 270 : 355}
                    step={mapping === 'topDown' ? 90 : 5}
                    onChange={setTurn}
                  />
                )}
              </>
            )}
          </div>

          {(shownKind === 'own' || (shownKind === 'image' && image)) && (
            <Slider
              label={t('upload.paletteSize')}
              value={colors}
              text={String(colors)}
              min={1}
              max={8}
              step={1}
              onChange={setColors}
            />
          )}

          <div>
            <div className="flex items-center gap-1.5 text-xs text-ink-300">
              <span className="mr-auto">{t('mesh.height')}</span>
              <MmInput
                value={heightMm}
                min={minMm}
                max={maxMm}
                onCommit={setHeightMm}
                aria-label={t('mesh.height')}
              />
              mm
            </div>
            <input
              type="range"
              min={minMm}
              max={maxMm}
              step={maxMm < 20 || !Number.isInteger(minMm) ? 0.1 : 1}
              value={heightMm}
              onChange={(e) => setHeightMm(parseFloat(e.target.value))}
              className="mt-1 w-full accent-accent-c"
              aria-label={t('mesh.height')}
            />
          </div>

          <div>
            <div className="text-xs text-ink-300 mb-1.5">{t('mesh.orient')}</div>
            <div role="group" aria-label={t('mesh.orient')} className="grid grid-cols-2 gap-2">
              <button type="button" className="btn !px-2 !text-xs whitespace-nowrap" onClick={() => setMesh(reorient(mesh, 'x'))}>
                {t('mesh.orient.forward')}
              </button>
              <button type="button" className="btn !px-2 !text-xs whitespace-nowrap" onClick={() => setMesh(reorient(mesh, 'y'))}>
                {t('mesh.orient.sideways')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default MeshUploadCard;
