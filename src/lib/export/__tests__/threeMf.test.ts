import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Filament, Layer } from '../../color/mixing';
import { fallbackPlan } from '../printPlan';
import { buildThreeMf, writeBambu3mf, type PackagePart } from '../threeMf';
import { buildMultiRegion3Mf } from '../threeMfMulti';
import { makeHeightMap, read3mf } from './meshProbe';

const white: Filament = {
  id: 'W', name: 'White', brand: 'test', color: { r: 1, g: 1, b: 1 }, td: 1, hex: '#ffffff',
};
const filaments = new Map([['W', white]]);
const layers: Layer[] = [{ filamentId: 'W', thickness: 0.6 }];
const amsSlots = ['W', null, null, null];
const plan = fallbackPlan([{ layers, cells: 1 }], { amsSlots, baseFilamentId: 'W', filaments });
const part: PackagePart = {
  name: 'Part_White',
  label: 'White',
  extruder: 1,
  vertices: (write) => write('<vertex x="0" y="0" z="0"/>'),
  triangles: (write) => write('<triangle v1="0" v2="0" v3="0"/>'),
};

function objectMeta(extra?: Record<string, string>, from = plan) {
  const { settings } = read3mf(writeBambu3mf('Box', [part], from, { objectSettings: extra }));
  const head = settings.slice(0, settings.indexOf('<part'));
  return [...head.matchAll(/<metadata key="([^"]+)" type="string" value="([^"]*)"\/>/g)].map(
    (m) => [m[1], m[2]],
  );
}

describe('writeBambu3mf', () => {
  it('pins layer height and solid infill on the object', () => {
    expect(objectMeta()).toEqual([
      ['name', 'Box'],
      ['extruder', '1'],
      ['layer_height', '0.08'],
      ['sparse_infill_density', '100%'],
      ['sparse_infill_pattern', 'zig-zag'],
      ['wall_generator', 'arachne'],
      ['wall_loops', '1'],
      ['min_bead_width', '65%'],
    ]);
  });

  it('leaves the infill pattern to the profile when the print is not solid', () => {
    expect(objectMeta({}, { ...plan, sparseInfillPercent: 15 })).toEqual([
      ['name', 'Box'],
      ['extruder', '1'],
      ['layer_height', '0.08'],
      ['sparse_infill_density', '15%'],
    ]);
  });

  it('lets the caller add object settings and replace the pinned ones', () => {
    expect(objectMeta({ sparse_infill_pattern: 'concentric', wall_loops: '3' })).toEqual([
      ['name', 'Box'],
      ['extruder', '1'],
      ['layer_height', '0.08'],
      ['sparse_infill_density', '100%'],
      ['sparse_infill_pattern', 'concentric'],
      ['wall_generator', 'arachne'],
      ['wall_loops', '3'],
      ['min_bead_width', '65%'],
    ]);
  });

  it('cleans names XML has no way to write', () => {
    const { settings } = read3mf(writeBambu3mf('a\u000b<b>\u0000 & 白\u{1f3a8}', [part], plan));
    expect(settings).toContain('value="a&lt;b&gt; &amp; 白\u{1f3a8}"');
  });

  it('writes the part subtype, normal_part unless told otherwise', () => {
    const { settings } = read3mf(writeBambu3mf('Box', [part, { ...part, subtype: 'modifier_part' }], plan));
    expect([...settings.matchAll(/<part id="(\d+)" subtype="(\w+)">/g)].map((m) => [m[1], m[2]])).toEqual([
      ['2', 'normal_part'],
      ['3', 'modifier_part'],
    ]);
  });
});

describe('3MF bytes', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const swatch = () => buildThreeMf({ layers, filaments, amsSlots, baseFilamentId: 'W' });
  const image = () =>
    buildMultiRegion3Mf({
      heightMap: makeHeightMap(2, 1, [0, 0], [layers]),
      filaments,
      amsSlots,
      baseFilamentId: 'W',
      thumbnailPng: Uint8Array.of(0x89, 0x50, 0x4e, 0x47),
    });

  it.each([
    ['swatch', swatch],
    ['image with a thumbnail', image],
  ])('are the same at any time: %s', (_, build) => {
    vi.setSystemTime(new Date(2026, 0, 1, 9, 30, 0));
    const first = build();
    vi.setSystemTime(new Date(2027, 6, 2, 21, 45, 10));
    expect(build()).toEqual(first);
    // DOS time and date, 2000-01-01
    expect([...first.slice(10, 14)]).toEqual([0, 0, 0x21, 0x28]);
  });
});
