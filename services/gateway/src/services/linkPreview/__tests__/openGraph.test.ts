import { describe, expect, it } from '@jest/globals';

import { cleanText, decodeHtml, extractPageMetadata } from '../openGraph';

const meta = (key: string, content: string): string => `<meta property="${key}" content="${content}">`;
const titled = (raw: string) => extractPageMetadata(meta('og:title', raw)).title;

describe('extractPageMetadata', () => {
  it('lit les balises Open Graph, l’ordre des attributs et la casse n’y changeant rien', () => {
    expect(
      extractPageMetadata(`<!doctype html><HTML><HEAD><TITLE>repli</TITLE>
        <META CONTENT='Le titre' PROPERTY='og:title'/>
        <meta name=og:description content=Court>
        <meta property = "og:site_name" content = "Le Site">
        ${meta('og:image', '/une.jpg?a=1&amp;b=2')}</HEAD>`),
    ).toEqual({ title: 'Le titre', description: 'Court', siteName: 'Le Site', imageUrl: '/une.jpg?a=1&b=2' });
  });

  it('se replie sur Twitter, puis sur <title> et la description ordinaire', () => {
    expect(extractPageMetadata('<title>Page\n  ordinaire</title><meta name="description" content="Dite">')).toEqual({
      title: 'Page ordinaire', description: 'Dite', siteName: null, imageUrl: null,
    });
    expect(extractPageMetadata('<title>x</title><meta name="twitter:title" content="T"><meta name="twitter:image" content="https://a.example/i.png">')).toMatchObject({
      title: 'T', imageUrl: 'https://a.example/i.png',
    });
  });

  it('un og:title vide ne masque pas <title>, et la première balise gagne', () => {
    expect(extractPageMetadata(`${meta('og:title', ' ')}<title>vrai</title>`).title).toBe('vrai');
    expect(extractPageMetadata(meta('og:title', 'un') + meta('og:title', 'deux')).title).toBe('un');
  });

  it('ignore ce qui est écrit dans un commentaire, un script, un style ou le corps', () => {
    const decoy = meta('og:title', 'leurre');
    const html = `<!-- ${decoy} --><script>"${decoy}"</script><style>${decoy}</style><noscript>${decoy}</noscript><body>${decoy}`;
    expect(extractPageMetadata(html).title).toBeNull();
    expect(extractPageMetadata(`</head>${decoy}`).title).toBeNull();
  });

  it('un « > » dans une valeur entre guillemets ne coupe pas la balise', () => {
    expect(titled('a > b')).toBe('a > b');
  });

  it('décode les entités en une seule passe', () => {
    expect(titled('L&#39;&eacute;t&#xE9; &laquo;&nbsp;ici&nbsp;&raquo; &hellip; &amp;lt;b&amp;gt; &#146; &inconnue; &#0;')).toBe(
      'L\'été « ici » … &lt;b&gt; ’ &inconnue; \ufffd',
    );
  });

  it('rend le balisage comme un TEXTE inerte', () => {
    expect(titled('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>');
  });

  it('retire contrôles, marques bidirectionnelles et étiquettes invisibles, garde un emoji composé', () => {
    expect(titled('a&#x202E;b\u2066c\u2069&#8203;d\u0000e\u200f&#xE0041;f')).toBe('abcdef');
    expect(titled('👩‍👩‍👧')).toBe('👩‍👩‍👧');
  });

  it('borne titre et description sans couper un caractère', () => {
    expect(titled('a'.repeat(300))).toHaveLength(300);
    const long = titled('😀'.repeat(400)) ?? '';
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long).toMatch(/^(😀)+…$/u);
    expect(extractPageMetadata(meta('og:description', 'b'.repeat(5000))).description).toHaveLength(600);
    expect(cleanText(' \u0001 ', 10)).toBeNull();
  });

  it.each([
    ['des chevrons', '<'.repeat(512 * 1024)],
    ['des commentaires ouverts', '<!--'.repeat(128 * 1024)],
    ['des balises jamais fermées', '<meta '.repeat(85 * 1024)],
    ['des guillemets jamais fermés', '<meta content="'.repeat(34 * 1024)],
    ['des titres jamais fermés', '<title>'.repeat(73 * 1024)],
    ['des scripts vides', '<script></script>'.repeat(30 * 1024)],
    ['des espaces', `<meta property="og:title" content="${' '.repeat(500 * 1024)}x`],
    ['des esperluettes', `<meta property="og:title" content="${'&#'.repeat(250 * 1024)}">`],
    ['des charset', 'charset '.repeat(64 * 1024)],
  ])('reste linéaire sur %s', (_name, html) => {
    const start = Date.now();
    extractPageMetadata(decodeHtml(Buffer.from(html), 'text/html'));
    expect(Date.now() - start).toBeLessThan(1500);
  });
});

describe('decodeHtml', () => {
  const latin = Buffer.from('<meta charset="iso-8859-1"><title>\xe9t\xe9</title>', 'latin1');

  it('lit le jeu de caractères de l’en-tête, puis de la balise, puis UTF-8', () => {
    expect(decodeHtml(Buffer.from('\xe9', 'latin1'), 'text/html; charset="ISO-8859-1"')).toBe('é');
    expect(decodeHtml(latin, 'text/html')).toContain('été');
    expect(decodeHtml(Buffer.from('L\x92\xe9t\xe9 \x80', 'latin1'), 'text/html; charset=windows-1252')).toBe('L’été €');
    expect(decodeHtml(Buffer.from('été'), 'text/html')).toBe('été');
    expect(decodeHtml(Buffer.from('été'), 'text/html; charset=nimporte')).toBe('été');
  });

  it('une marque d’ordre des octets prime', () => {
    expect(decodeHtml(Buffer.from('\ufeffété', 'utf16le'), 'text/html; charset=utf-8')).toBe('été');
  });
});
