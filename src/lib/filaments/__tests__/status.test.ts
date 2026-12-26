import { describe, expect, it } from 'vitest';
import { hexToRgb } from '../../color/conversion';
import type { Filament } from '../../color/mixing';
import { DEFAULT_FILAMENTS } from '../defaults';
import { builtIn, libraryKM, resetPatch, spoolStatus } from '../status';

const cyan = DEFAULT_FILAMENTS.find((f) => f.id === 'bambu-cyan')!;
const km = { k: [1, 1, 1], s: [1, 1, 1] } as NonNullable<Filament['km']>;
const spool = (id: string, hex: string, over: Partial<Filament> = {}): Filament => ({
  id,
  name: id,
  brand: '',
  hex,
  color: hexToRgb(hex),
  td: 3,
  ...over,
});

describe('spool status', () => {
  it('tells calibrated, measured and estimated apart', () => {
    expect(spoolStatus(cyan)).toBe('measured');
    expect(spoolStatus({ ...cyan, calibratedAt: 1 })).toBe('calibrated');
    expect(spoolStatus({ km: undefined, calibratedAt: 1 })).toBe('estimated');
  });

  it('knows the library values of library spools only', () => {
    expect(libraryKM(spool('bambu-cyan', cyan.hex, { km }))).toEqual(cyan.km);
    expect(libraryKM(spool('bambu-cyan', '#1177aa'))).toBeUndefined();
    expect(libraryKM(spool('my-own-spool', cyan.hex))).toBeUndefined();
    expect(builtIn('bambu-cyan')).toEqual({ hex: cyan.hex, td: cyan.td, km: cyan.km });
    expect(builtIn('bambu-10300')).toEqual({ hex: '#ff6a13' });
    expect(builtIn('my-own-spool')).toBeUndefined();
  });
});

describe('resetPatch', () => {
  it('has nothing to take back on an untouched spool', () => {
    expect(resetPatch(cyan)).toBeNull();
    expect(resetPatch({ ...cyan, name: 'renamed', hex: cyan.hex.toUpperCase() })).toBeNull();
    expect(resetPatch(spool('bambu-10300', '#ff6a13'))).toBeNull();
    expect(resetPatch(spool('mine', '#123456'))).toBeNull();
  });

  it('takes a measured spool back to its colour, TD and coefficients', () => {
    const back = { hex: cyan.hex, td: cyan.td, km: cyan.km, calibratedAt: undefined };
    expect(resetPatch({ ...cyan, km, calibratedAt: 5 })).toEqual(back);
    expect(resetPatch({ ...cyan, hex: '#00ffff', km: undefined, td: 6 })).toEqual(back);
    expect(resetPatch({ ...cyan, km: undefined })).toEqual(back);
  });

  it('takes an official colour back to its hex and keeps the TD', () => {
    expect(resetPatch(spool('bambu-10300', '#ff0000'))).toEqual({ hex: '#ff6a13', td: 3, km: undefined, calibratedAt: undefined });
    expect(resetPatch(spool('bambu-10300', '#ff6a13', { km, calibratedAt: 5 }))?.km).toBeUndefined();
  });

  it('clears the calibration of an own spool', () => {
    expect(resetPatch(spool('mine', '#123456', { km, calibratedAt: 5 }))).toEqual({
      hex: '#123456',
      td: 3,
      km: undefined,
      calibratedAt: undefined,
    });
  });
});
