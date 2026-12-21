import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

import { withoutDocumentComments } from './build-document-comments';

const SOURCE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'index.html'), 'utf8');

describe('le document construit ne télécharge pas les commentaires de développement (#22544)', () => {
  test('un commentaire seul sur ses lignes part avec son indentation et son retour à la ligne', () => {
    const html = '<head>\n    <meta charset="utf-8" />\n    <!-- pourquoi\n         ce viewport -->\n    <meta name="viewport" content="width=device-width" />\n</head>';

    expect(withoutDocumentComments(html)).toBe('<head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width" />\n</head>');
  });

  test('un commentaire entre deux éléments d’une même ligne part, les éléments restent', () => {
    expect(withoutDocumentComments('<head><title>Meeshy</title><!-- note --><link rel="icon" href="/i.png" /></head>')).toBe(
      '<head><title>Meeshy</title><link rel="icon" href="/i.png" /></head>',
    );
  });

  test('le texte d’un script ou d’une feuille de style ne change pas, même s’il contient « <!-- »', () => {
    const script = '<script>const marqueur = "<!-- pas un commentaire -->";</script>';
    const style = '<style>/* <!-- */ body { color: red }</style>';

    expect(withoutDocumentComments(`<head>${script}${style}</head>`)).toBe(`<head>${script}${style}</head>`);
  });

  test('le doctype reste', () => {
    expect(withoutDocumentComments('<!doctype html>\n<!-- x -->\n<html></html>')).toBe('<!doctype html>\n<html></html>');
  });

  test('l’index.html du dépôt perd ses commentaires et garde ses balises et ses marqueurs d’amorçage', () => {
    const construit = withoutDocumentComments(SOURCE);

    expect(SOURCE).toContain('<!--');
    expect(construit).not.toContain('<!--');
    expect(construit).toContain('/*@INLINE_SCHEME_BOOTSTRAP@*/');
    expect(construit).toContain('/*@INLINE_INTERFACE_LANGUAGE_BOOTSTRAP@*/');
    expect(construit.match(/<(meta|link|script|title|div)\b/g)).toEqual(SOURCE.match(/<(meta|link|script|title|div)\b/g));
    expect(construit.length).toBeLessThan(SOURCE.length);
  });
});
