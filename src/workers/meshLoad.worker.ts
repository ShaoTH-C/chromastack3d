/// <reference lib="webworker" />

import { browserEnv } from '../lib/mesh/browserEnv';
import type { MeshData, MeshNotice } from '../lib/mesh/contract';
import { MeshLoadError, type MeshLoadCode } from '../lib/mesh/loadModel';
import { loadFiles } from '../lib/mesh/loadSet';

export type LoadRequest = { path: string; file: Blob }[];

export type LoadReply =
  | { type: 'result'; mesh: MeshData; notices: MeshNotice[] }
  | { type: 'error'; code: MeshLoadCode; file?: string };

function post(msg: LoadReply, transfer: Transferable[] = []) {
  (self as unknown as Worker).postMessage(msg, transfer);
}

self.onmessage = async (e: MessageEvent<LoadRequest>) => {
  try {
    const files = await Promise.all(e.data.map(async (f) => ({ path: f.path, bytes: new Uint8Array(await f.file.arrayBuffer()) })));
    const { mesh, notices } = await loadFiles(files, browserEnv);
    const buffers = [mesh.positions.buffer, mesh.uv?.buffer, mesh.texture?.rgba.buffer].filter((b): b is ArrayBuffer => !!b);
    post({ type: 'result', mesh, notices }, [...new Set(buffers)]);
  } catch (err) {
    if (err instanceof MeshLoadError) post({ type: 'error', code: err.code, file: err.file });
    else post({ type: 'error', code: 'broken' });
  }
};
