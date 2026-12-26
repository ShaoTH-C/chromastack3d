import { strToU8, zlibSync } from 'fflate';

export interface PdfPage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

const A4 = '595.28 841.89';

const utf16Hex = (s: string) =>
  Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('');

function dropAlpha(rgba: Uint8ClampedArray): Uint8Array {
  const rgb = new Uint8Array((rgba.length / 4) * 3);
  for (let i = 0, o = 0; i < rgba.length; i += 4) {
    rgb[o++] = rgba[i];
    rgb[o++] = rgba[i + 1];
    rgb[o++] = rgba[i + 2];
  }
  return rgb;
}

export function pdfFromPages(pages: PdfPage[], title: string): Uint8Array {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const bytes = (b: Uint8Array) => {
    chunks.push(b);
    length += b.length;
  };
  const text = (s: string) => bytes(strToU8(s, true));
  const object = (dict: string, stream?: Uint8Array) => {
    offsets.push(length);
    text(`${offsets.length} 0 obj\n<<${dict}${stream ? ` /Length ${stream.length}` : ''}>>\n`);
    if (stream) {
      text('stream\n');
      bytes(stream);
      text('\nendstream\n');
    }
    text('endobj\n');
  };

  text('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  object('/Type /Catalog /Pages 2 0 R');
  const pageId = (i: number) => 4 + i * 3;
  object(`/Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}]`);
  object(`/Title <feff${utf16Hex(title)}> /Creator (ChromaStack3D)`);
  pages.forEach((p, i) => {
    const id = pageId(i);
    object(
      `/Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4}] /Contents ${id + 1} 0 R ` +
        `/Resources <</XObject <</P ${id + 2} 0 R>>>>`,
    );
    const [w, h] = A4.split(' ');
    object('', strToU8(`${w} 0 0 ${h} 0 0 cm /P Do`));
    object(
      `/Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} ` +
        '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode',
      zlibSync(dropAlpha(p.rgba)),
    );
  });

  const xref = length;
  text(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const o of offsets) text(`${String(o).padStart(10, '0')} 00000 n \n`);
  text(`trailer\n<</Size ${offsets.length + 1} /Root 1 0 R /Info 3 0 R>>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
