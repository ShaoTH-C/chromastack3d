const SUPPORTED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const TEXT_INPUTS = ['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number'];

export function clipboardImageFile(data: Pick<DataTransfer, 'items'> | null | undefined): File | null {
  const items = data?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind !== 'file' || !it.type.startsWith('image/')) continue;
    const file = it.getAsFile();
    if (file) return file;
  }
  return null;
}

export function isTextEntry(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; type?: string; isContentEditable?: boolean } | null;
  if (!el) return false;
  if (el.tagName === 'INPUT') return TEXT_INPUTS.includes(el.type ?? '');
  return el.tagName === 'TEXTAREA' || el.isContentEditable === true;
}

export async function readClipboardImage(): Promise<Blob | null> {
  const clip = (navigator as Navigator & {
    clipboard?: Clipboard & { read?: () => Promise<ClipboardItem[]> };
  }).clipboard;
  if (!clip || typeof clip.read !== 'function') return null;

  let items: ClipboardItem[];
  try {
    items = await clip.read();
  } catch {
    return null;
  }
  for (const item of items ?? []) {
    const type = (item.types ?? []).find((t) => SUPPORTED_TYPES.includes(t));
    if (!type) continue;
    try {
      return await item.getType(type);
    } catch {
      continue;
    }
  }
  return null;
}
