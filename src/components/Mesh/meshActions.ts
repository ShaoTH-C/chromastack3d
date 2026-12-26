import { useAppStore } from '../../store/useAppStore';
import { dialogOpen } from '../../hooks/useDialogFocus';
import type { PickedFile } from '../../lib/mesh/loadFile';
import { MeshLoadError } from '../../lib/mesh/loadModel';

export const MODEL_ACCEPT = '.glb,.gltf,.obj,.3mf,.stl,.ply,.zip,.mtl,.bin,.png,.jpg,.jpeg,.webp';

const SAMPLE_NAME = 'mesh.sampleName';

let latest = 0;

export async function loadModelFiles(files: PickedFile[]): Promise<void> {
  if (files.length === 0 || dialogOpen()) return;
  const id = ++latest;
  useAppStore.getState().setMeshLoading(true);
  try {
    const { loadMeshFiles } = await import('../../lib/mesh/loadFile');
    const { mesh, notices } = await loadMeshFiles(files);
    if (id !== latest) return;
    useAppStore.getState().setMesh(mesh);
    useAppStore.setState({ meshNotices: notices });
    useAppStore.getState().setMeshLoading(false);
  } catch (e) {
    if (id !== latest) return;
    const code = e instanceof MeshLoadError ? e.code : 'broken';
    const file = e instanceof MeshLoadError && e.file ? `|${e.file}` : '';
    useAppStore.getState().setMeshLoading(false, `mesh.error.${code}${file}`);
  }
}

export async function loadSampleModel(): Promise<void> {
  const { sampleMesh } = await import('../../lib/mesh/sample');
  const store = useAppStore.getState();
  latest++;
  store.setMesh(sampleMesh(SAMPLE_NAME));
  useAppStore.setState({ meshNotices: [] });
  store.setMeshLoading(false);
}

export function removeModel(): () => void {
  latest++;
  const { mesh, meshNotices, meshHeightMm, meshColorKind, meshMapping } = useAppStore.getState();
  const clean = { meshPlan: null, meshFailed: false, meshLoading: false, meshError: null };
  useAppStore.setState({ ...clean, mesh: null, meshNotices: [] });
  return () => {
    latest++;
    useAppStore.setState({ ...clean, mesh, meshNotices, meshHeightMm, meshColorKind, meshMapping });
  };
}

export async function loadWrapImage(file: File | undefined): Promise<void> {
  if (!file) return;
  try {
    const { bitmapToTexture } = await import('../../lib/mesh/loadFile');
    const tex = await bitmapToTexture(file);
    useAppStore.getState().setMeshImage({ ...tex, name: file.name });
    useAppStore.getState().setMeshLoading(false);
  } catch {
    useAppStore.getState().setMeshLoading(false, 'mesh.error.image');
  }
}

// the sample's name is an i18n key
export function modelStem(name: string, t: (key: string) => string): string {
  return t(name).replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_') || 'model';
}
