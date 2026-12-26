import type { LoadReply } from '../../workers/meshLoad.worker';
import type { FileEntry } from './files';
import { MeshLoadError } from './loadModel';
import type { Loaded } from './loadSet';

export { bitmapToTexture } from './picture';

export interface PickedFile {
  path: string;
  file: Blob;
}

function inWorker(files: PickedFile[]): Promise<Loaded> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../../workers/meshLoad.worker.ts', import.meta.url), { type: 'module' });
    const end = (f: () => void) => {
      worker.terminate();
      f();
    };
    worker.onmessage = (e: MessageEvent<LoadReply>) => {
      const m = e.data;
      if (m.type === 'result') end(() => resolve({ mesh: m.mesh, notices: m.notices }));
      else end(() => reject(new MeshLoadError(m.code, m.file)));
    };
    worker.onerror = () => end(() => reject(new Error('worker')));
    worker.postMessage(files);
  });
}

export async function readFiles(files: PickedFile[]): Promise<FileEntry[]> {
  return Promise.all(files.map(async (f) => ({ path: f.path, bytes: new Uint8Array(await f.file.arrayBuffer()) })));
}

export async function loadMeshFiles(files: PickedFile[]): Promise<Loaded> {
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      return await inWorker(files);
    } catch (e) {
      if (e instanceof MeshLoadError) throw e;
    }
  }
  const [{ loadFiles }, { browserEnv }] = await Promise.all([import('./loadSet'), import('./browserEnv')]);
  return loadFiles(await readFiles(files), browserEnv);
}
