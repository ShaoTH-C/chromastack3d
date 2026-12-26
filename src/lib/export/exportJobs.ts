import type { HeightMap } from '../image/contract';
import { exportMesh3mf, type MeshExportOptions, type MeshSolveRequest } from '../mesh/solveMesh';
import { pdfFromPages, type PdfPage } from './pdfFile';
import { buildStl, type StlOptions } from './stlExport';
import { buildMultiRegion3Mf, type MultiExportOptions } from './threeMfMulti';

export type ExportJob =
  | { kind: 'image3mf'; opts: MultiExportOptions }
  | { kind: 'imageStl'; heightMap: HeightMap; opts?: StlOptions }
  | { kind: 'mesh3mf'; request: MeshSolveRequest; opts: MeshExportOptions }
  | { kind: 'pdf'; pages: PdfPage[]; title: string };

export function runExportJob(
  job: ExportJob,
  onProgress?: (fraction: number) => void,
): Uint8Array {
  switch (job.kind) {
    case 'image3mf':
      return buildMultiRegion3Mf(job.opts, onProgress);
    case 'imageStl':
      return buildStl(job.heightMap, job.opts);
    case 'mesh3mf':
      return exportMesh3mf(job.request, job.opts, onProgress);
    case 'pdf':
      return pdfFromPages(job.pages, job.title);
  }
}
