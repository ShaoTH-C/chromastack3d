import type { PrintSettings } from '../color/mixing';

export type ImageStyle = 'flat' | 'relief' | 'backlit';

const WHITE = { r: 1, g: 1, b: 1 };

export const IMAGE_STYLES: Record<ImageStyle, Partial<PrintSettings>> = {
  flat: { viewingMode: 'reflective', reliefMm: 0, printFlipped: false, addWhiteTop: false },
  relief: { viewingMode: 'reflective', reliefMm: 1.2, printFlipped: false, addWhiteTop: false },
  backlit: { viewingMode: 'transmissive', illuminant: WHITE, reliefMm: 2, printFlipped: true, addWhiteTop: false },
};

export function imageStyle(s: PrintSettings): ImageStyle {
  if (s.viewingMode === 'transmissive') return 'backlit';
  // face down the relief would be on the back
  return (s.reliefMm ?? 0) > 0 && !s.printFlipped ? 'relief' : 'flat';
}
