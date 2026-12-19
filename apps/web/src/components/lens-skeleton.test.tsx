import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { LensSkeletonRows } from './lens-skeleton';
import { ROW_HEIGHT } from './lens-row';
import { SECTION_TOGGLE_MIN_HEIGHT } from './lens-sticker';

describe('LensSkeletonRows — F5/§5 étape 9 (#5650)', () => {
  const html = renderToStaticMarkup(
    <ul>
      <LensSkeletonRows />
    </ul>,
  );

  test('six lignes, chacune data-skeleton-row', () => {
    expect((html.match(/data-skeleton-row/g) ?? []).length).toBe(6);
  });

  test(`chaque ligne mesure ROW_HEIGHT (${ROW_HEIGHT}px), importé — jamais un littéral réécrit`, () => {
    expect((html.match(new RegExp(`height:${ROW_HEIGHT}px`, 'g')) ?? []).length).toBe(6);
  });

  test('aucun texte VISIBLE (seulement des barres décoratives et un bandeau de section invisible)', () => {
    // Le bandeau fantôme (`SkeletonSectionStub`, revue-correction) porte un
    // texte `visibility: hidden` — présent dans le MARKUP (c'est ce qui lui
    // donne la hauteur exacte de `LensSticker`, sans dupliquer le calcul de
    // ligne du navigateur) mais jamais LU ni vu : on l'exclut explicitement
    // plutôt que d'affaiblir l'assertion à « aucun texte du tout ».
    const withoutTags = html
      .replace(/<span style="visibility:hidden">Chargement<\/span>/, '')
      .replace(/<[^>]+>/g, '')
      .trim();
    expect(withoutTags).toBe('');
    expect(html).toContain('visibility:hidden');
  });

  test(`le bandeau fantôme a la hauteur du bandeau REPLIABLE (${SECTION_TOGGLE_MIN_HEIGHT}px, #10103) — sinon la première rangée saute quand le contenu remplace le squelette`, () => {
    expect(html).toContain(`min-height:${SECTION_TOGGLE_MIN_HEIGHT}px`);
    expect(html).toMatch(/<h2 aria-hidden="true"[^>]*padding:0 /);
  });
});

describe('LensSkeletonRows — les rangées sont faites du squelette du kit (#21704)', () => {
  const kit = renderToStaticMarkup(<LensSkeletonRows />);

  test('chaque rangée porte un cercle de 44 et trois lignes du kit, sans fondu fait main', () => {
    expect((kit.match(/data-kit-skeleton="" data-shape="circle"/g) ?? []).length).toBe(6);
    expect((kit.match(/data-kit-skeleton="" data-shape="line"/g) ?? []).length).toBe(18);
    expect(kit).not.toContain('transition-duration:300ms');
  });
});
