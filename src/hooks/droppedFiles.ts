export interface DroppedFile {
  path: string;
  file: File;
}

const MAX_DROPPED = 2000;

export const pickedFiles = (list: FileList | null | undefined): DroppedFile[] =>
  Array.from(list ?? [], (file) => ({ path: file.name, file }));

function walk(entry: FileSystemEntry, out: Promise<DroppedFile>[], pending: Promise<void>[]) {
  if (out.length >= MAX_DROPPED) return;
  const path = entry.fullPath.replace(/^\//, '');
  if (entry.isFile) {
    out.push(new Promise((resolve, reject) => (entry as FileSystemFileEntry).file((file) => resolve({ path, file }), reject)));
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  pending.push(
    new Promise((resolve) => {
      // readEntries hands out a folder in batches
      const more = () =>
        reader.readEntries((batch) => {
          if (batch.length === 0) return resolve();
          for (const e of batch) walk(e, out, pending);
          more();
        }, () => resolve());
      more();
    }),
  );
}

// Only works inside the drop handler
export async function droppedFiles(data: DataTransfer): Promise<DroppedFile[]> {
  const entries = Array.from(data.items ?? [], (i) => (i.kind === 'file' ? i.webkitGetAsEntry?.() ?? null : null)).filter((e) => e !== null);
  if (entries.length === 0 || entries.every((e) => e.isFile)) return pickedFiles(data.files);
  const out: Promise<DroppedFile>[] = [];
  const pending: Promise<void>[] = [];
  for (const e of entries) walk(e, out, pending);
  for (let i = 0; i < pending.length; i++) await pending[i];
  return Promise.all(out);
}
