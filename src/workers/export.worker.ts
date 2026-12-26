/// <reference lib="webworker" />

import { runExportJob, type ExportJob } from '../lib/export/exportJobs';

export type ExportMessage =
  | { type: 'progress'; fraction: number }
  | { type: 'result'; bytes: Uint8Array }
  | { type: 'error'; message: string };

function post(msg: ExportMessage, transfer: Transferable[] = []) {
  (self as unknown as Worker).postMessage(msg, transfer);
}

self.onmessage = (e: MessageEvent<ExportJob>) => {
  try {
    const bytes = runExportJob(e.data, (fraction) => post({ type: 'progress', fraction }));
    post({ type: 'result', bytes }, [bytes.buffer as ArrayBuffer]);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
