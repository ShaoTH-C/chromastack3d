import { describe, expect, it } from 'vitest';
import { isChunkLoadError } from '../chunkError';

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: http://localhost/assets/decode-Bx1.js',
    'error loading dynamically imported module: http://localhost/assets/decode-Bx1.js',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/UploadCard-Cd2.css',
  ])('%s', (message) => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true);
  });

  it('is false for a bad image and for non-errors', () => {
    expect(isChunkLoadError(new DOMException('The source image could not be decoded.', 'InvalidStateError'))).toBe(false);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });
});
