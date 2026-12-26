import { describe, expect, it } from 'vitest';
import { fileKind, planDrop } from '../useFileDrop';

const file = (name: string, type = '') => ({ name, type });

describe('fileKind', () => {
  it.each(['a.stl', 'A.OBJ', 'b.glb', 'c.gltf', 'd.3mf', 'e.ply', 'pack.zip'])('%s is a model', (name) => {
    expect(fileKind(file(name, 'application/octet-stream'))).toBe('model');
  });

  it('pictures go by type, or by name when the system gives none', () => {
    expect(fileKind(file('shot', 'image/png'))).toBe('picture');
    expect(fileKind(file('photo.JPG'))).toBe('picture');
    expect(fileKind(file('logo.svg'))).toBe('picture');
  });

  it('anything else is nothing', () => {
    expect(fileKind(file('notes.txt', 'text/plain'))).toBeNull();
    expect(fileKind(file('stl'))).toBeNull();
    expect(fileKind(file('movie.mp4', 'video/mp4'))).toBeNull();
  });
});

describe('planDrop', () => {
  const lake = file('lake.png', 'image/png');
  const hill = file('hill.jpg', 'image/jpeg');
  const vase = file('vase.obj');

  it('a picture opens in image mode from any tab', () => {
    for (const mode of ['swatch', 'image', 'mesh']) {
      expect(planDrop([lake], mode, false)).toEqual({ open: 'picture', file: lake, extra: false });
    }
  });

  it('on the 3D tab with a model loaded it wraps the model', () => {
    expect(planDrop([lake], 'mesh', true).open).toBe('wrap');
    expect(planDrop([lake], 'image', true).open).toBe('picture');
  });

  it('a model wins, its textures may come along', () => {
    expect(planDrop([lake, vase, file('vase.mtl')], 'swatch', false)).toEqual({ open: 'model', file: vase, extra: false });
  });

  it('several pictures: the first one, and it says so', () => {
    expect(planDrop([file('a.txt'), hill, lake], 'image', false)).toEqual({ open: 'picture', file: hill, extra: true });
  });

  it('nothing usable', () => {
    expect(planDrop([file('a.txt'), file('b.pdf', 'application/pdf')], 'image', false).open).toBeNull();
    expect(planDrop([], 'mesh', true).open).toBeNull();
  });
});
