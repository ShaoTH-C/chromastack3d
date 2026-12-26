import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExportMessage } from '../../../workers/export.worker';
import type { Filament } from '../../color/mixing';
import { DEFAULT_FILAMENTS } from '../../filaments/defaults';
import { solidTexture } from '../../mesh/colorMap';
import { boxSoup } from '../../mesh/__tests__/solids';
import { DEFAULT_SETTINGS } from '../../../store/defaults';
import { findPrinter } from '../bambuProject';
import { exportInWorker } from '../exportClient';
import { runExportJob, type ExportJob } from '../exportJobs';
import type { MultiExportOptions } from '../threeMfMulti';
import { makeHeightMap } from './meshProbe';

const scope = {
  onmessage: null as ((e: { data: ExportJob }) => void) | null,
  postMessage: null as ((msg: ExportMessage, transfer: Transferable[]) => void) | null,
};

const spawned: FakeWorker[] = [];

class FakeWorker {
  onmessage: ((e: { data: ExportMessage }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  transferred: Transferable[] = [];
  terminate = vi.fn();

  constructor() {
    spawned.push(this);
  }

  postMessage(job: ExportJob, transfer: Transferable[] = []) {
    const data = structuredClone(job, { transfer });
    queueMicrotask(() => {
      scope.postMessage = (msg, moved) => {
        this.transferred.push(...moved);
        this.onmessage?.({ data: structuredClone(msg, { transfer: moved }) });
      };
      scope.onmessage?.({ data });
    });
  }
}

class BrokenWorker extends FakeWorker {
  postMessage() {
    queueMicrotask(() => this.onerror?.({}));
  }
}

const heightMap = makeHeightMap(4, 3, [0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0, 0], [
  [{ filamentId: 'bambu-white', thickness: 0.6 }, { filamentId: 'bambu-cyan', thickness: 0.16 }],
  [{ filamentId: 'bambu-white', thickness: 0.6 }, { filamentId: 'bambu-yellow', thickness: 0.32 }],
]);
const opts: MultiExportOptions = {
  heightMap,
  filaments: new Map<string, Filament>(DEFAULT_FILAMENTS.map((f) => [f.id, f])),
  amsSlots: ['bambu-white', 'bambu-cyan', 'bambu-magenta', 'bambu-yellow'],
  baseFilamentId: 'bambu-white',
  thumbnailPng: Uint8Array.of(0x89, 0x50, 0x4e, 0x47),
};
const image: ExportJob = { kind: 'image3mf', opts };
const stl: ExportJob = { kind: 'imageStl', heightMap, opts: { viewFrom: 'bottom' } };
const mesh: ExportJob = {
  kind: 'mesh3mf',
  request: {
    positions: boxSoup(8, 8, 4),
    size: [8, 8, 4],
    scale: 1,
    uv: null,
    wrap: null,
    texture: solidTexture({ r: 0.2, g: 0.6, b: 0.5 }),
    colors: 1,
    solve: { ...opts, baseThickness: 0.6, filaments: DEFAULT_FILAMENTS, settings: DEFAULT_SETTINGS },
  },
  opts: { title: 'cube', printer: findPrinter('A1') },
};

beforeAll(async () => {
  vi.stubGlobal('self', scope);
  await import('../../../workers/export.worker');
});

beforeEach(() => {
  spawned.length = 0;
  vi.stubGlobal('Worker', FakeWorker);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('exportInWorker', () => {
  it.each([image, stl, mesh])('$kind matches a build on this thread', async (job) => {
    expect(await exportInWorker(job)).toEqual(runExportJob(job));
    expect(spawned[0].transferred).toHaveLength(1);
    expect(heightMap.pixelToBin).toHaveLength(12);
  });

  it('reports progress up to 1', async () => {
    const seen: number[] = [];
    await exportInWorker(image, { onProgress: (f) => seen.push(f) });
    expect(seen.length).toBeGreaterThan(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen[seen.length - 1]).toBe(1);
  });

  it('builds on this thread when there is no Worker', async () => {
    vi.stubGlobal('Worker', undefined);
    expect(await exportInWorker(stl)).toEqual(runExportJob(stl));
    expect(spawned).toHaveLength(0);
  });

  it('passes on a builder error, and the next export works', async () => {
    const empty = makeHeightMap(2, 1, [0, 0], [[]]);
    await expect(
      exportInWorker({ kind: 'image3mf', opts: { ...opts, heightMap: empty } }),
    ).rejects.toThrow('nothing to print');
    expect(await exportInWorker(stl)).toEqual(runExportJob(stl));
    expect(spawned.map((w) => w.terminate.mock.calls.length)).toEqual([1, 1]);
  });

  it('rejects when the script never loads, and the next export works', async () => {
    vi.stubGlobal('Worker', BrokenWorker);
    await expect(exportInWorker(stl)).rejects.toThrow(/^$/);
    vi.stubGlobal('Worker', FakeWorker);
    expect(await exportInWorker(stl)).toEqual(runExportJob(stl));
    expect(spawned.map((w) => w.terminate.mock.calls.length)).toEqual([1, 1]);
  });
});
