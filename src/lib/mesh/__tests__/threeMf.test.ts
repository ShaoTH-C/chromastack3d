import { describe, it, expect } from 'vitest';
import { zipSync } from 'fflate';
import { assemble } from '../atlas';
import type { MeshTexture } from '../contract';
import { loadFiles } from '../loadSet';
import { splitPainted } from '../paintTree';
import { parse3mf } from '../parse3mf';
import { weld } from '../weld';

const text = (s: string) => new TextEncoder().encode(s);
const picture: MeshTexture = { rgba: new Uint8ClampedArray([0, 0, 255, 255]), width: 1, height: 1 };
const decode = async () => picture;

const RELS = '<Relationships><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';

const VERTS = '<vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="1e1"/>';
const FACES = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]];

function mesh(attrs: string[] = []): string {
  const tris = FACES.map((f, i) => `<triangle v1="${f[0]}" v2="${f[1]}" v3="${f[2]}"${attrs[i] ? ` ${attrs[i]}` : ''}/>`).join('');
  return `<mesh><vertices>${VERTS}</vertices><triangles>${tris}</triangles></mesh>`;
}

function model(resources: string, build: string, unit = 'millimeter'): string {
  return `<?xml version="1.0"?><model unit="${unit}" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources>${resources}</resources><build>${build}</build></model>`;
}

const pack = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries({ '_rels/.rels': RELS, ...files }).map(([k, v]) => [k, text(v)])));
const colorsOf = (t: MeshTexture | null) => {
  const out = new Set<string>();
  if (t) for (let i = 0; i < t.rgba.length; i += 4) out.add([t.rgba[i], t.rgba[i + 1], t.rgba[i + 2]].join(','));
  return [...out].sort();
};

describe('3MF', () => {
  it('reads a plain mesh with its unit and transforms', async () => {
    const zip = pack({
      '3D/3dmodel.model': model(
        `<object id="1" type="model">${mesh()}</object><object id="2" type="model"><components><component objectid="1" transform="2 0 0 0 2 0 0 0 2 100 0 0"/></components></object>`,
        '<item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 5"/><item objectid="1" printable="0"/>',
        'inch',
      ),
    });
    const { parts, unitMm, notices } = await parse3mf(zip, decode);
    expect(unitMm).toBe(25.4);
    expect(notices).toEqual([]);
    expect(parts).toHaveLength(1);
    expect(parts[0].colors).toBeNull();
    expect(parts[0].positions).toHaveLength(36);
    expect(Array.from(parts[0].positions.subarray(3, 6))).toEqual([100, 20, 5]);
    const { mesh: m } = await loadFiles([{ path: 'a.3mf', bytes: zip }], { decode });
    expect(m.size).toEqual([20, 20, 20]);
    expect(m.source.format).toBe('3mf');
  });

  it('reads colours from base materials and colour groups', async () => {
    const zip = pack({
      '3D/3dmodel.model': model(
        '<basematerials id="5"><base name="a" displaycolor="#FF0000"/><base name="b" displaycolor="#00FF00FF"/></basematerials>' +
          '<m:colorgroup id="6"><m:color color="#0000FF"/><m:color color="#FFFFFF"/></m:colorgroup>' +
          `<object id="1" type="model" pid="5" pindex="1">${mesh(['pid="5" p1="0"', '', 'pid="6" p1="0"', 'pid="6" p1="0" p2="1" p3="1"'])}</object>`,
        '<item objectid="1"/>',
      ),
    });
    const { parts } = await parse3mf(zip, decode);
    const raw = assemble(parts);
    expect(colorsOf(raw.texture)).toEqual(['0,0,255', '0,255,0', '170,170,255', '255,0,0']);
  });

  it('reads a texture group with its coordinates', async () => {
    const zip = pack({
      '3D/3dmodel.model': model(
        '<m:texture2d id="3" path="/3D/Textures/skin.png" contenttype="image/png"/>' +
          '<m:texture2dgroup id="4" texid="3"><m:tex2coord u="0" v="0"/><m:tex2coord u="1" v="0"/><m:tex2coord u="0" v="0.25"/></m:texture2dgroup>' +
          `<object id="1" type="model">${mesh(['pid="4" p1="0" p2="1" p3="2"', 'pid="4" p1="0" p2="1" p3="2"', 'pid="4" p1="0" p2="1" p3="2"', 'pid="4" p1="0" p2="1" p3="2"'])}</object>`,
        '<item objectid="1"/>',
      ),
      '3D/Textures/skin.png': 'png',
    });
    const { parts } = await parse3mf(zip, decode);
    expect(parts).toHaveLength(1);
    expect(parts[0].image).toBe(picture);
    expect(Array.from(parts[0].uv!.subarray(0, 6))).toEqual([0, 1, 1, 1, 0, 0.75]);
  });

  const bambu = (settings: string, paint: string[] = [], filaments = ['#FFFFFF', '#FF0000', '#00FF00', '#0000FF']) =>
    pack({
      '3D/3dmodel.model': model(
        '<object id="7" type="model"><components><component p:path="/3D/Objects/object_1.model" objectid="1"/><component p:path="/3D/Objects/object_1.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 20 0 0"/><component p:path="/3D/Objects/object_1.model" objectid="3"/></components></object>',
        '<item objectid="7" printable="1"/>',
      ),
      '3D/Objects/object_1.model': model(`<object id="1" type="model">${mesh(paint)}</object><object id="2" type="model">${mesh()}</object><object id="3" type="model">${mesh()}</object>`, ''),
      'Metadata/model_settings.config': `<config><object id="7"><metadata key="extruder" value="2"/>${settings}</object></config>`,
      'Metadata/project_settings.config': JSON.stringify({ filament_colour: filaments }),
    });
  const PARTS =
    '<part id="1" subtype="normal_part"><metadata key="extruder" value="3"/></part><part id="2" subtype="normal_part"></part><part id="3" subtype="modifier_part"><metadata key="extruder" value="4"/></part>';

  it('gives Bambu parts the colour of their filament and leaves modifiers out', async () => {
    const { parts, notices } = await parse3mf(bambu(PARTS), decode);
    expect(notices).toEqual([{ key: 'mesh.notice.modifiers' }]);
    expect(parts[0].positions).toHaveLength(72);
    expect(colorsOf(assemble(parts).texture)).toEqual(['0,255,0', '255,0,0']);
  });

  it('treats one filament for everything as no colour', async () => {
    const one = '<part id="1" subtype="normal_part"></part><part id="2" subtype="normal_part"></part><part id="3" subtype="normal_part"></part>';
    const { parts } = await parse3mf(bambu(one), decode);
    expect(parts[0].colors).toBeNull();
    expect(assemble(parts).texture).toBeNull();
  });

  it('splits painted triangles the way Bambu Studio does', async () => {
    // face 0 all filament 4, face 1 in four with one corner in filament 1
    const { parts } = await parse3mf(bambu(PARTS, ['paint_color="1C"', 'paint_color="40003"']), decode);
    const raw = assemble(parts);
    expect(colorsOf(raw.texture)).toEqual(['0,0,255', '0,255,0', '255,0,0', '255,255,255']);
    expect(weld(parts[0].positions.subarray(0, parts[0].positions.length - 36)).openEdges).toBe(0);
  });

  it('refuses a sliced file and one without a model', async () => {
    const sliced = zipSync({ 'Metadata/plate_1.gcode': text('G1'), '_rels/.rels': text(RELS), '3D/3dmodel.model': text(model('', '')) });
    await expect(parse3mf(sliced, decode)).rejects.toMatchObject({ code: 'sliced' });
    await expect(parse3mf(pack({ '3D/3dmodel.model': model('', '') }), decode)).rejects.toMatchObject({ code: 'empty' });
    await expect(parse3mf(zipSync({ 'readme.txt': text('x') }), decode)).rejects.toMatchObject({ code: 'broken' });
  });
});

describe('paint tree', () => {
  const verts = new Float32Array([0, 0, 0, 4, 0, 0, 0, 4, 0, 4, 4, 0]);
  const tris = new Uint32Array([0, 1, 2, 1, 3, 2]);
  const run = (paint: Record<number, string>) => splitPainted(verts, 4, tris, 2, new Map(Object.entries(paint).map(([k, v]) => [+k, v])));
  const area = (m: ReturnType<typeof run>, state: number) => {
    let sum = 0;
    for (let t = 0; t < m.state.length; t++) {
      if (m.state[t] !== state) continue;
      const [a, b, c] = [0, 1, 2].map((k) => m.triangles[t * 3 + k] * 3);
      sum += ((m.vertices[b] - m.vertices[a]) * (m.vertices[c + 1] - m.vertices[a + 1]) - (m.vertices[c] - m.vertices[a]) * (m.vertices[b + 1] - m.vertices[a + 1])) / 2;
    }
    return sum;
  };

  it('reads leaf states, also the ones past 2', () => {
    expect(Array.from(run({ 0: '4' }).state)).toEqual([1, 0]);
    expect(Array.from(run({ 0: '8', 1: '0C' }).state)).toEqual([2, 3]);
    expect(Array.from(run({ 1: '2FC' }).state)).toEqual([0, 20]);
  });

  it('splits one, two and three sides, keeping the winding', () => {
    // one side, special side 1: children are stored last first
    const one = run({ 0: '845' });
    expect(area(one, 1)).toBeCloseTo(4);
    expect(area(one, 2)).toBeCloseTo(4);
    const two = run({ 0: '4802' });
    expect(area(two, 1)).toBeCloseTo(2);
    expect(area(two, 2)).toBeCloseTo(2);
    expect(area(two, 0)).toBeCloseTo(4 + 8);
    const three = run({ 0: '48003' });
    expect(area(three, 1)).toBeCloseTo(2);
    expect(area(three, 2)).toBeCloseTo(2);
    const deep = run({ 0: '0004444' + '33' });
    expect(area(deep, 1)).toBeCloseTo(2);
    expect(area(deep, 0)).toBeCloseTo(6 + 8);
  });

  it('merges children that all have one state and ignores a broken tree', () => {
    const merged = run({ 0: '44443' });
    expect(merged.triangles).toHaveLength(6);
    expect(Array.from(merged.state)).toEqual([1, 0]);
    expect(Array.from(run({ 0: '43' }).state)).toEqual([0, 0]);
    expect(Array.from(run({ 0: 'zz' }).state)).toEqual([0, 0]);
  });

  it('leaves no vertex in the middle of a neighbour edge', () => {
    const m = run({ 0: '48003' });
    const soup = new Float32Array(m.triangles.length * 3);
    m.triangles.forEach((v, i) => soup.set(m.vertices.subarray(v * 3, v * 3 + 3), i * 3));
    const open = weld(soup).openEdges;
    const plain = new Float32Array(18);
    tris.forEach((v, i) => plain.set(verts.subarray(v * 3, v * 3 + 3), i * 3));
    expect(open).toBe(weld(plain).openEdges + 2);
    expect(area(m, 0) + area(m, 1) + area(m, 2)).toBeCloseTo(16);
  });
});
