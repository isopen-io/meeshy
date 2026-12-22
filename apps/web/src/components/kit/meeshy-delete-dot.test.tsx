import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';

import { MeeshyDeleteDot } from './meeshy-delete-dot';
import { MEESHY_DELETE_DOT, meeshyDeleteDotFill, meeshyDeleteDotOutset } from './meeshy-delete-dot-recipe';

type Vectors = {
  readonly diametre: number;
  readonly croix: number;
  readonly fondOpacite: number;
  readonly cible: number;
  readonly debord: number;
};

const VECTORS: Vectors = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../../docs/product/kit/K57-MeeshyDeleteDot.vectors.json', import.meta.url)), 'utf8'),
);

const markup = (props: Partial<Parameters<typeof MeeshyDeleteDot>[0]> = {}): string =>
  renderToStaticMarkup(<MeeshyDeleteDot label="Retirer la page 2" onPress={() => {}} {...props} />);

describe('K57 · MeeshyDeleteDot — la recette suit les vecteurs partagés avec iOS (#25840)', () => {
  test('rond de 14, croix de 8, fond à 55 %, cible de 44, débord de 15', () => {
    expect(MEESHY_DELETE_DOT.diameter).toBe(VECTORS.diametre);
    expect(MEESHY_DELETE_DOT.glyph).toBe(VECTORS.croix);
    expect(MEESHY_DELETE_DOT.fillPercent / 100).toBe(VECTORS.fondOpacite);
    expect(MEESHY_DELETE_DOT.tapTarget).toBe(VECTORS.cible);
    expect(meeshyDeleteDotOutset()).toBe(VECTORS.debord);
  });

  test('un rond plus grand que la cible ne déborde jamais en négatif', () => {
    expect(meeshyDeleteDotOutset(50, 44)).toBe(0);
  });

  test('le fond est la toile des médias à 55 %', () => {
    expect(meeshyDeleteDotFill()).toBe('color-mix(in srgb, var(--color-media-backdrop) 55%, transparent)');
  });
});

describe('K57 · MeeshyDeleteDot — la vue', () => {
  test('un bouton de 44 nommé par l’hôte, un rond de 14 muet, une croix de 8', () => {
    const html = markup();
    expect(html).toContain('<button type="button"');
    expect(html).toContain('aria-label="Retirer la page 2"');
    expect(html).toContain('width:44px;height:44px');
    expect(html).toContain('width:14px;height:14px');
    expect(html).toContain('width="8" height="8"');
    expect(html).toMatch(/<span aria-hidden="true"/);
  });

  test('le rond est centré par défaut, posé où l’hôte le dit sinon', () => {
    expect(markup()).toContain('top:15px;inset-inline-start:15px');
    expect(markup({ dotTop: 0, dotInsetInlineStart: -20 })).toContain('top:0;inset-inline-start:-20px');
  });

  test('les attributs de sonde de l’hôte et son style passent au bouton', () => {
    const html = markup({ 'data-story-studio-page-delete': true, style: { marginInlineStart: -8 } });
    expect(html).toContain('data-story-studio-page-delete="true"');
    expect(html).toContain('margin-inline-start:-8px');
    expect(html).toContain('data-kit-delete-dot=""');
  });
});
