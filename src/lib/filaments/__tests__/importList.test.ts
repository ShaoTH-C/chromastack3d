import { describe, expect, it } from 'vitest';
import { DEFAULT_FILAMENTS } from '../defaults';
import { addSpools, parseSpoolList } from '../importList';

const hueforge = {
  Filaments: [
    { Brand: 'Bambu Lab', Color: '#0086D6', Name: 'Cyan', Owned: true, Transmissivity: 5.1, Type: 'PLA Basic', uuid: 'u-1' },
    { Brand: 'Bambu Lab', Color: '#FF6A13', Name: 'Basic Orange', Owned: false, Transmissivity: 3.2, Type: 'PLA', uuid: 'u-2' },
    { Brand: 'Bambu Lab', Color: '#E4BD68', Name: 'Silk Gold', Transmissivity: 2, Type: 'PLA', uuid: 'u-3' },
    { Brand: 'Polymaker', Color: '#12AB34FF', Name: 'PolyTerra Green', Transmissivity: 2.75, Type: 'PLA', uuid: 'u-4' },
    { Brand: 'Clear Co', Color: 'eeeeee', Name: 'Glass', Transmissivity: 120, Type: 'PETG', uuid: 'u-5' },
    { Brand: 'Nobody', Color: 'blue', Name: 'No colour', Transmissivity: 1, Type: 'PLA', uuid: 'u-6' },
    { Brand: 'Polymaker', Color: '#12AB34', Name: 'PolyTerra Green', Transmissivity: 2.75, Type: 'PLA', uuid: 'u-4' },
    { Brand: 'Bambu Lab Matte', Color: '#111111', Name: 'Charcoal', Owned: true, Transmissivity: 0.5, Type: 'PLA', uuid: '{u-7}' },
    { Brand: 'ZLabs', Color: '#ffff7f', Name: 'Yellow', Owned: true, Transmissivity: 5, Type: 'PLA+', uuid: '{63fcbd85-1512-412f-b3ce-d0731461cc7f}' },
    'junk',
  ],
};

describe('HueForge library', () => {
  const list = parseSpoolList(JSON.stringify(hueforge), 'en')!;
  const by = (id: string) => list.spools.find((f) => f.id === id);

  it('counts what came in and what did not', () => {
    expect(list.spools).toHaveLength(7);
    expect(list.skipped).toBe(3);
  });

  it('keeps the measured values of a built-in spool', () => {
    const cyan = DEFAULT_FILAMENTS.find((f) => f.id === 'bambu-cyan')!;
    expect(by('bambu-cyan')).toMatchObject({ km: cyan.km, td: cyan.td, hex: cyan.hex });
  });

  it('gives an official colour its id and the TD of the file', () => {
    expect(by('bambu-10300')).toMatchObject({ name: 'PLA Basic Orange', hex: '#ff6a13', td: 3.2 });
  });

  it('finds the line in the brand too', () => {
    expect(list.spools.find((f) => f.name === 'PLA Matte Charcoal')).toMatchObject({ hex: '#000000', td: 0.5 });
  });

  it('takes another line or brand as it is', () => {
    expect(by('hf_u-3')).toMatchObject({ brand: 'Bambu Lab', name: 'PLA Silk Gold', hex: '#e4bd68', td: 2 });
    expect(by('hf_u-4')).toMatchObject({ brand: 'Polymaker', name: 'PLA PolyTerra Green', hex: '#12ab34', td: 2.75 });
    expect(by('hf_u-4')?.color.g).toBeCloseTo(0xab / 255, 5);
    expect(by('hf_u-5')).toMatchObject({ name: 'PETG Glass', hex: '#eeeeee', td: 50 });
    expect(by('hf_63fcbd85-1512-412f-b3ce-d0731461cc7f')).toMatchObject({ name: 'PLA+ Yellow', td: 5 });
  });

  it('reads keys in any case and a bare array', () => {
    const bare = parseSpoolList(JSON.stringify([{ brand: 'A', NAME: 'Red', color: '#ff0000', TD: '1.5' }]), 'en')!;
    expect(bare.spools[0]).toMatchObject({ id: 'hf_a_red_ff0000', brand: 'A', name: 'Red', td: 1.5 });
  });

  it('follows the language for official names', () => {
    expect(parseSpoolList(JSON.stringify(hueforge), 'zh')!.spools.find((f) => f.id === 'bambu-10300')?.name).toBe(
      'PLA Basic 橙色',
    );
  });
});

describe('CSV', () => {
  it('reads a headed file in any column order', () => {
    const list = parseSpoolList('Brand;Hex;Name;TD\r\nA;#102030;"One";1,5\nB;nope;Two;2\nC;405060;Three;\n', 'en')!;
    expect(list.skipped).toBe(1);
    expect(list.spools.map((f) => [f.brand, f.name, f.hex])).toEqual([
      ['A', 'One', '#102030'],
      ['C', 'Three', '#405060'],
    ]);
    expect(list.spools[1].td).toBeGreaterThan(0);
  });

  it('reads name, hex, td without a header', () => {
    const list = parseSpoolList('Sky,#87ceeb,4.5\nNight,#101020,0.6,Mine', 'en')!;
    expect(list.spools).toMatchObject([
      { name: 'Sky', hex: '#87ceeb', td: 4.5, brand: '' },
      { name: 'Night', hex: '#101020', td: 0.6, brand: 'Mine' },
    ]);
  });
});

describe('not a list', () => {
  it.each(['', 'hello', '{"a":1}', '[]', '[1,2]', '{"Filaments":[{"Name":"x"}]}', 'name,hex\nx,y'])('%j', (text) => {
    expect(parseSpoolList(text, 'en')).toBeNull();
  });
});

describe('addSpools', () => {
  it('skips what the library has, by id or by brand and name', () => {
    const list = parseSpoolList(JSON.stringify(hueforge), 'en')!;
    const library = [...DEFAULT_FILAMENTS, { ...list.spools[3], id: 'typed-by-hand', name: 'pla polyterra green' }];
    const { filaments, added } = addSpools(library, list.spools);
    expect(added.map((f) => f.id)).toEqual([
      'bambu-10300', 'hf_u-3', 'hf_u-5', 'bambu-11101', 'hf_63fcbd85-1512-412f-b3ce-d0731461cc7f',
    ]);
    expect(filaments).toHaveLength(library.length + 5);
  });
});
