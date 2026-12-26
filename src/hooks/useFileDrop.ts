import { useEffect, useState } from 'react';
import { SAMPLES } from '../components/Image/samples';
import { toast } from '../components/Layout/Toast';
import { translate } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import { droppedFiles, type DroppedFile } from './droppedFiles';
import { dialogOpen } from './useDialogFocus';
import { loadImage, loadSampleImage } from './useImagePipeline';

const MODEL_TYPES = ['stl', 'obj', 'glb', 'gltf', '3mf', 'ply', 'zip'];
const PICTURE_TYPES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif'];

type Dropped = Pick<File, 'name' | 'type'>;

export function fileKind(file: Dropped): 'model' | 'picture' | null {
  const ext = /\.([^.]+)$/.exec(file.name.toLowerCase())?.[1] ?? '';
  if (MODEL_TYPES.includes(ext)) return 'model';
  return file.type.startsWith('image/') || PICTURE_TYPES.includes(ext) ? 'picture' : null;
}

export interface DropPlan<F extends Dropped> {
  open: 'model' | 'picture' | 'wrap' | null;
  file?: F;
  extra: boolean;
}

export function planDrop<F extends Dropped>(files: F[], mode: string, hasModel: boolean): DropPlan<F> {
  const model = files.find((f) => fileKind(f) === 'model');
  if (model) return { open: 'model', file: model, extra: false };
  const pictures = files.filter((f) => fileKind(f) === 'picture');
  if (pictures.length === 0) return { open: null, extra: false };
  return { open: mode === 'mesh' && hasModel ? 'wrap' : 'picture', file: pictures[0], extra: pictures.length > 1 };
}

function openDropped(files: DroppedFile[]) {
  // a dialog may have opened while a folder was read
  if (files.length === 0 || dialogOpen()) return;
  const { mode, mesh, lang, setMode } = useAppStore.getState();
  const { open, file, extra } = planDrop(files.map((f) => f.file), mode, mesh !== null);
  if (!open || !file) {
    toast(translate(lang, 'drop.unsupported'), { variant: 'warn' });
    return;
  }
  if (extra) toast(translate(lang, 'drop.firstOnly'));
  if (open === 'picture') {
    setMode('image');
    void loadImage(file, file.name);
    return;
  }
  setMode('mesh');
  void import('../components/Mesh/meshActions').then((m) => (open === 'wrap' ? m.loadWrapImage(file) : m.loadModelFiles(files)));
}

// a dragged thumbnail carries itself as a file, this names the picture it stands for
export const SAMPLE_DRAG = 'application/x-chromastack-sample';

function openSample(name: string): boolean {
  const sample = SAMPLES.find((s) => s.name === name);
  if (!sample) return false;
  const { lang, setMode } = useAppStore.getState();
  setMode('image');
  void loadSampleImage(sample.url, translate(lang, sample.name));
  return true;
}

const carriesFiles = (e: DragEvent) =>
  e.dataTransfer?.types.some((type) => type === 'Files' || type === SAMPLE_DRAG) === true;

export function useFileDrop(): boolean {
  const [over, setOver] = useState(false);

  useEffect(() => {
    let depth = 0;
    const onEnter = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth++;
      setOver(!dialogOpen());
    };
    const onLeave = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const onOver = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = dialogOpen() ? 'none' : 'copy';
    };
    const onDrop = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth = 0;
      setOver(false);
      e.preventDefault();
      if (!e.dataTransfer || dialogOpen() || openSample(e.dataTransfer.getData(SAMPLE_DRAG))) return;
      void droppedFiles(e.dataTransfer).then(openDropped);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  return over;
}
