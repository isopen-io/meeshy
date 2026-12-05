import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';
import ts from 'typescript';

import { PRESS_FEEDBACK, PRESS_FEEDBACK_WITHIN } from '@/lib/view/press-feedback';

/**
 * **CHAQUE CONTRÔLE DES ÉCRANS DE COMMUNAUTÉ RÉPOND AU TOUCHER** (#18318, N6).
 *
 * L'audit du 2026-11-14 a relevé qu'aucune carte ni aucun bouton des écrans
 * de communauté (liste, détail, membres, invitation, création, réglages,
 * liens) ne montrait d'état pressé : toucher « Rejoindre » ne produisait rien
 * dans l'image, et l'on touchait deux fois.
 *
 * Garde d'INVENTAIRE : tout `<button>`, `<Link>` ou `<a>` de ces fichiers
 * porte une réponse au toucher — `PRESS_FEEDBACK`, une classe `active:` locale
 * ou une recette du kit (`glass-touch`, `kit-button`). Elle ne juge pas
 * l'amplitude ; elle refuse le silence, y compris d'un contrôle ajouté demain.
 */

const ROUTES = dirname(fileURLToPath(import.meta.url));
const COMPONENTS = join(ROUTES, '..', 'components');

const communityFiles = (): readonly string[] => [
  ...readdirSync(ROUTES)
    .filter((name) => /^communit(y|ies)[\w-]*\.tsx$/.test(name) && !name.includes('.test.'))
    .map((name) => join(ROUTES, name)),
  join(COMPONENTS, 'search-communities-band.tsx'),
  join(ROUTES, 'link-families-parts.tsx'),
];

const PRESSABLE_TAGS = new Set(['button', 'Link', 'a']);
const ANSWERS_TOUCH = /PRESS_FEEDBACK|active:|glass-touch|kit-button/;
const ANSWERS_WITHIN = /PRESS_FEEDBACK_WITHIN/;

const classNameOf = (source: ts.SourceFile, node: ts.JsxOpeningElement | ts.JsxSelfClosingElement): string =>
  node.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(source) === 'className')?.getText(source) ?? '';

const answeredByAncestor = (source: ts.SourceFile, node: ts.Node): boolean => {
  const parent = node.parent;
  if (parent === undefined) return false;
  if (ts.isJsxElement(parent) && ANSWERS_WITHIN.test(classNameOf(source, parent.openingElement))) return true;
  return answeredByAncestor(source, parent);
};

const silentControls = (file: string): readonly string[] => {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      const answers = ANSWERS_TOUCH.test(classNameOf(source, node)) || answeredByAncestor(source, node);
      if (PRESSABLE_TAGS.has(tag) && !answers) {
        found.push(`${file.slice(ROUTES.length - 'routes'.length)}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} <${tag}>`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

describe('#18318 — l’état pressé des écrans de communauté', () => {
  test('la garde lit bien les écrans de communauté', () => {
    expect(communityFiles().length).toBeGreaterThan(15);
  });

  test('aucun bouton ni lien n’est silencieux au toucher', () => {
    expect(communityFiles().flatMap(silentControls)).toEqual([]);
  });

  test('aucune réponse au toucher locale : la famille passe par PRESS_FEEDBACK ou le kit, retenue sous « Réduire les animations »', () => {
    const local = communityFiles().flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, index) => ({ line, at: `${file.slice(ROUTES.length - 'routes'.length)}:${index + 1}` }))
        .filter(({ line }) => /\bactive:\S/.test(line) && !/motion-reduce:/.test(line))
        .map(({ at }) => at),
    );
    expect(local).toEqual([]);
  });

  test('la réponse au toucher se retient sous « Réduire les animations » : aucune échelle, un voile', () => {
    expect(PRESS_FEEDBACK).toContain('active:scale-');
    expect(PRESS_FEEDBACK).toContain('motion-reduce:active:scale-100');
    expect(PRESS_FEEDBACK).toContain('motion-reduce:active:opacity-');
    expect(PRESS_FEEDBACK).toContain('motion-reduce:transition-none');
    expect(PRESS_FEEDBACK).toContain('transition-transform');
  });

  test('une carte dont le lien est étiré répond quand on le touche, retenue de même', () => {
    expect(PRESS_FEEDBACK_WITHIN).toContain('has-[a:active]:scale-');
    expect(PRESS_FEEDBACK_WITHIN).toContain('motion-reduce:has-[a:active]:scale-100');
    expect(PRESS_FEEDBACK_WITHIN).toContain('motion-reduce:has-[a:active]:opacity-');
    expect(PRESS_FEEDBACK_WITHIN).toContain('motion-reduce:transition-none');
  });
});
