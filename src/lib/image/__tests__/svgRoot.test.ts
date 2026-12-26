import { describe, expect, it } from 'vitest';
import { sizeSvgRoot } from '../svgRoot';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const viewBoxOf = (svg: string) => /viewBox="([^"]*)"/.exec(svg)![1].split(' ').map(Number);

describe('sizeSvgRoot', () => {
  it.each([
    ['viewBox only', 'viewBox="0 0 300 200"', 1024, 683, [0, 0, 300, 200]],
    ['percent size', 'width="100%" height="100%" viewBox="0 0 300 200"', 1024, 683, [0, 0, 300, 200]],
    ['width only', 'width="300" viewBox="0 0 300 200"', 1024, 683, [0, 0, 300, 200]],
    ['height only', 'height="40" viewBox="0 0 24 24"', 1024, 1024, [0, 0, 24, 24]],
    ['size and viewBox disagree', 'width="200" height="100" viewBox="0 0 24 24"', 1024, 512, [0, 0, 24, 24]],
    ['px without a viewBox', 'width="240px" height="120"', 1024, 512, [0, 0, 240, 120]],
    ['mm', 'width="25.4mm" height="50.8mm"', 512, 1024, [0, 0, 96, 192]],
    ['em', 'width="2em" height="1em"', 1024, 512, [0, 0, 32, 16]],
    ['1em icon', 'width="1em" height="1em" viewBox="0 0 512 512"', 1024, 1024, [0, 0, 512, 512]],
    ['nothing at all', '', 1024, 512, [0, 0, 300, 150]],
    ['width, no viewBox', 'width="600"', 1024, 256, [0, 0, 600, 150]],
    ['commas and a negative origin', 'viewBox="-12,-12, 24,48"', 512, 1024, [-12, -12, 24, 48]],
    ['zero width', 'width="0" height="10" viewBox="0 0 20 10"', 1024, 512, [0, 0, 20, 10]],
    ['broken viewBox', 'width="50" height="50" viewBox="0 0 24"', 1024, 1024, [0, 0, 50, 50]],
  ])('%s', (_, attrs, width, height, box) => {
    const out = sizeSvgRoot(`<svg ${NS} ${attrs}><rect width="5" height="5"/></svg>`, 1024)!;
    expect([out.width, out.height]).toEqual([width, height]);
    expect(out.svg).toContain(`<svg ${NS} width="${width}" height="${height}" viewBox="`);
    expect(out.svg).toContain('<rect width="5" height="5"/></svg>');
    viewBoxOf(out.svg).forEach((v, i) => expect(v).toBeCloseTo(box[i], 6));
  });

  it('replaces the old attributes and leaves the rest alone', () => {
    const src = `<svg ${NS} width="100%" stroke-width="2" height="100%" data-height="7" viewBox="0 0 300 200" preserveAspectRatio="xMinYMin slice">`;
    expect(sizeSvgRoot(src, 1024)!.svg).toBe(
      `<svg ${NS} stroke-width="2" data-height="7" preserveAspectRatio="xMinYMin slice" width="1024" height="683" viewBox="0 0 300 200">`,
    );
  });

  it('reads single quotes and a > inside a value', () => {
    const src = "<svg xmlns='http://www.w3.org/2000/svg' aria-label='a > b' viewBox='0 0 24 12'/>";
    expect(sizeSvgRoot(src, 100)!.svg).toBe(
      `<svg xmlns='http://www.w3.org/2000/svg' aria-label='a > b' width="100" height="50" viewBox="0 0 24 12"/>`,
    );
  });

  it('skips the prolog, comments and doctype', () => {
    const head = [
      '\uFEFF<?xml version="1.0" encoding="UTF-8"?>',
      '<!-- was <svg width="9" height="9"> -->',
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [',
      '  <!ENTITY ns_svg "http://www.w3.org/2000/svg">',
      ']>',
      '',
    ].join('\n');
    expect(sizeSvgRoot(`${head}<svg xmlns="&ns_svg;"\n  viewBox="0 0 32 32">`, 64)!.svg).toBe(
      `${head}<svg xmlns="&ns_svg;" width="64" height="64" viewBox="0 0 32 32">`,
    );
  });

  it('keeps a namespace prefix', () => {
    const src = '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" viewBox="0 0 10 5"><svg:g/></svg:svg>';
    expect(sizeSvgRoot(src, 100)!.svg).toBe(
      '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 10 5"><svg:g/></svg:svg>',
    );
  });

  it('adds the namespaces a pasted snippet lacks', () => {
    expect(sizeSvgRoot('<svg viewBox="0 0 10 5"/>', 100)!.svg).toBe(
      `<svg width="100" height="50" viewBox="0 0 10 5" ${NS}/>`,
    );
    expect(sizeSvgRoot('<svg viewBox="0 0 10 5"><use xlink:href="#a"/></svg>', 100)!.svg).toBe(
      `<svg width="100" height="50" viewBox="0 0 10 5" ${NS} xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#a"/></svg>`,
    );
    const whole = `<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 5"><use xlink:href="#a"/></svg>`;
    expect(sizeSvgRoot(whole, 100)!.svg.match(/xmlns/g)).toHaveLength(2);
  });

  it('returns null without an svg root', () => {
    expect(sizeSvgRoot('', 1024)).toBeNull();
    expect(sizeSvgRoot('<html><body><svg viewBox="0 0 1 1"/></body></html>', 1024)).toBeNull();
    expect(sizeSvgRoot('<!-- <svg viewBox="0 0 1 1"/>', 1024)).toBeNull();
  });
});
