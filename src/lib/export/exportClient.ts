import type { ExportMessage } from '../../workers/export.worker';
import type { ExportJob } from './exportJobs';

export interface ExportRunOptions {
  onProgress?: (fraction: number) => void;
  transfer?: Transferable[];
}

export async function exportInWorker(
  job: ExportJob,
  { onProgress, transfer = [] }: ExportRunOptions = {},
): Promise<Uint8Array> {
  if (typeof Worker === 'undefined') {
    const { runExportJob } = await import('./exportJobs');
    return runExportJob(job, onProgress);
  }
  const worker = new Worker(new URL('../../workers/export.worker.ts', import.meta.url), {
    type: 'module',
  });
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<ExportMessage>) => {
        const msg = e.data;
        if (msg.type === 'progress') onProgress?.(msg.fraction);
        else if (msg.type === 'result') resolve(msg.bytes);
        else reject(new Error(msg.message));
      };
      worker.onerror = (e) => reject(new Error(e.message));
      worker.onmessageerror = () => reject(new Error('could not read the finished file'));
      worker.postMessage(job, transfer);
    });
  } finally {
    worker.terminate();
  }
}
