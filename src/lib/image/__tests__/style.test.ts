import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../store/defaults';
import { IMAGE_STYLES, imageStyle, type ImageStyle } from '../style';

const styled = (style: ImageStyle) => ({ ...DEFAULT_SETTINGS, ...IMAGE_STYLES[style] });

describe('imageStyle', () => {
  it.each(['flat', 'relief', 'backlit'] as const)('reads %s back from its own settings', (style) => {
    expect(imageStyle(styled(style))).toBe(style);
  });

  it('calls a relief that is printed face down flat, the solver leaves the height out', () => {
    expect(imageStyle({ ...styled('relief'), printFlipped: true })).toBe('flat');
  });

  it('stays backlit whichever way up it is printed', () => {
    expect(imageStyle({ ...styled('backlit'), printFlipped: false })).toBe('backlit');
    expect(imageStyle({ ...styled('backlit'), reliefMm: 0 })).toBe('backlit');
  });
});
