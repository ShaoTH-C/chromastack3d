import { unzipSync } from 'fflate';
import { MeshLoadError } from './loadModel';

export interface FileEntry {
  path: string;
  bytes: Uint8Array;
}

const MAX_ZIP_ENTRIES = 5000;
const MAX_ZIP_BYTES = 768 * 1024 * 1024;

const clean = (path: string) => path.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
export const baseName = (path: string) => clean(path).split('/').pop() ?? path;
export const extension = (path: string) => /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? '';

function resolve(dir: string, ref: string): string {
  const out: string[] = [];
  for (const seg of `${dir}${ref}`.split('/')) {
    if (seg === '..') out.pop();
    else if (seg !== '.' && seg !== '') out.push(seg);
  }
  return out.join('/');
}

export class FileSet {
  private byPath = new Map<string, FileEntry>();
  private byName = new Map<string, FileEntry>();

  constructor(readonly entries: FileEntry[]) {
    for (const e of entries) {
      const path = clean(e.path).toLowerCase();
      if (!this.byPath.has(path)) this.byPath.set(path, e);
      const name = baseName(path);
      if (!this.byName.has(name)) this.byName.set(name, e);
    }
  }

  find(ref: string, from = ''): FileEntry | undefined {
    let r = ref;
    try {
      r = decodeURIComponent(ref);
    } catch {
      // a literal % in the name
    }
    r = clean(r.trim());
    const at = clean(from);
    const dir = at.includes('/') ? at.slice(0, at.lastIndexOf('/') + 1) : '';
    return this.byPath.get(resolve(dir, r).toLowerCase()) ?? this.byPath.get(resolve('', r).toLowerCase()) ?? this.byName.get(baseName(r).toLowerCase());
  }
}

export const isZip = (bytes: Uint8Array) => bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] < 8 && bytes[3] < 9;

// fflate never writes past the size in the directory
export function unzip(bytes: Uint8Array, keep: (path: string) => boolean): FileEntry[] {
  let count = 0;
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        if (++count > MAX_ZIP_ENTRIES) throw new MeshLoadError('zipBig');
        if (f.name.endsWith('/') || !keep(f.name)) return false;
        total += f.originalSize;
        if (total > MAX_ZIP_BYTES) throw new MeshLoadError('zipBig');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof MeshLoadError) throw e;
    throw new MeshLoadError('zip');
  }
  return Object.entries(files).map(([path, data]) => ({ path, bytes: data }));
}
