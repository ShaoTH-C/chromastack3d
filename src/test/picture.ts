import type { SourceImage } from '../lib/image/contract';

const COLORS = [
  [158, 216, 242], [239, 194, 80], [141, 125, 196], [246, 247, 251],
  [90, 184, 126], [63, 120, 188], [70, 134, 106], [234, 124, 92],
];

export function testPicture(width = 120, height = 80): SourceImage {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const block = Math.floor((x * 4) / width) + 4 * Math.floor((y * 2) / height);
      rgba.set([...COLORS[block], 255], (y * width + x) * 4);
    }
  }
  return { rgba, width, height };
}
