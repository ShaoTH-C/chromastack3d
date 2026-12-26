import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { translate } from '../../../i18n';
import { Credits, GithubLink, ProjectFooter } from '../About';

describe('project links', () => {
  it('links the named GitHub icon directly to the repository', () => {
    const link = renderToStaticMarkup(createElement(GithubLink));
    expect(link).toContain('href="https://github.com/ShaoTH-C/chromastack3d"');
    expect(link).toMatch(/aria-label="[^"]*GitHub/);
    expect(link).toContain('rel="noreferrer"');
  });

  it('renders the author as plain text with the credits closed', () => {
    const footer = renderToStaticMarkup(createElement(ProjectFooter));
    expect(footer).toContain('aria-haspopup="dialog"');
    expect(footer).toContain('© 2026 BobShaoTH');
    expect(footer).not.toContain('href=');
    expect(footer).not.toContain('ChromaPrint3D');
  });

  it.each(['zh', 'en'] as const)('keeps full licenses and data attribution available in %s', (lang) => {
    const t = (key: string) => translate(lang, key);
    const credits = renderToStaticMarkup(createElement(Credits, { t }));
    expect(credits).toContain('href="./licenses.txt"');
    expect(credits).toContain(t('about.full'));
    expect(credits).toContain('href="https://github.com/Neroued/ChromaPrint3D"');
    expect(credits).toContain('Apache 2.0');
    expect(credits).toContain('Three.js');
    expect(credits).toContain('CC0');
    expect(credits).not.toMatch(/>about\./);
  });
});
