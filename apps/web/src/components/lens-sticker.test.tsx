import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import lentilleTokens from '@meeshy/shared/design/lentille-tokens.json';

import { PINNED_BAND_INSET } from '@/lib/lens/pinned-rail';

import { LensSection, LensSticker } from './lens-sticker';

describe('le sticker de section', () => {
  test('rend un <h2 data-sticker> en casse normale, transformé en capitales par le rendu', () => {
    const html = renderToStaticMarkup(<LensSticker id="lentille.today" />);
    expect(html).toContain('data-sticker="lentille.today"');
    expect(html).toMatch(/<h2[^>]*class="[^"]*uppercase[^"]*"[^>]*>Aujourd&#x27;hui<\/h2>/);
  });

  test("n'est ni un bouton ni une rangée : aucun tabindex, aucun <button>, aucun data-row", () => {
    const html = renderToStaticMarkup(<LensSticker id="pinned" />);
    expect(html).not.toContain('<button');
    expect(html).not.toContain('tabindex');
    expect(html).not.toContain('data-row');
  });

  test('les cotes proviennent EXACTEMENT de lentille-tokens.json — aucun littéral recopié', () => {
    const html = renderToStaticMarkup(<LensSticker id="lentille.older" />);
    const sticker = lentilleTokens.list.sticker;
    expect(html).toContain(`font-size:${sticker.size}px`);
    expect(html).toContain(`font-weight:${sticker.weight}`);
    expect(html).toContain(`letter-spacing:${sticker.letterSpacingEm}em`);
    expect(html).toContain(`padding:${sticker.padding.vertical}px ${sticker.padding.horizontal}px`);
  });

  /* LE COLLANT SUIT LE CHROME (#24573) — la bande du rail compact se révèle
     sous l'en-tête, par-dessus le haut du scrollport : un sticker collé à
     `top: 0` passerait dessous. Son repère est la variable que l'écran pose
     depuis la loi (`PINNED_BAND_INSET`), jamais un 48 recopié ni un `top-0`
     figé ; sans écran pour la poser, son repli le laisse au bord. */
  const allIds = ['pinned', 'lentille.live', 'lentille.today', 'lentille.yesterday', 'lentille.thisWeek', 'lentille.older'] as const;
  for (const id of allIds) {
    test(`l'en-tête ${id} est COLLANT plein largeur, sous la bande du rail quand elle est révélée`, () => {
      const html = renderToStaticMarkup(<LensSticker id={id} />);
      expect(html).toContain('sticky');
      expect(html).not.toContain('top-0');
      expect(html).toContain(`top:${PINNED_BAND_INSET}`);
    });
  }
});

/**
 * LE BLOC DE SECTION BORNE LE COLLANT (revue #5694) — sans lui, tous les
 * en-têtes s'empilent en haut du scrollport au lieu de se chasser l'un
 * l'autre : `position: sticky` est borné par le bloc CONTENEUR, et à plat ce
 * conteneur est la liste ENTIÈRE. Le témoin épingle donc la STRUCTURE : le
 * `<h2>` collant est le premier enfant du bloc de section, et les rangées
 * vivent dans une liste qui lui est PROPRE.
 */
describe('le bloc de section', () => {
  const html = renderToStaticMarkup(
    <LensSection id="lentille.today">
      <li data-row="c1">rangée</li>
    </LensSection>,
  );

  test("l'en-tête collant est DANS le bloc de section, avant sa liste de rangées", () => {
    expect(html).toContain('data-section="lentille.today"');
    expect(html.indexOf('data-section')).toBeLessThan(html.indexOf('data-sticker'));
    expect(html.indexOf('data-sticker')).toBeLessThan(html.indexOf('data-row'));
  });

  test('les rangées sont dans une liste PROPRE à la section, jamais frères de son en-tête', () => {
    expect(html).toMatch(/<\/h2><ul[^>]*><li data-row=/);
  });

  test("le bloc ne rétrécit pas — il est l'élément flex de la liste, comme les rangées l'étaient", () => {
    expect(html).toMatch(/data-section="[^"]*"[^>]*class="[^"]*shrink-0/);
  });

  /**
   * TOUTE section porte la jonction, la PREMIÈRE comprise (#5694, correction
   * défaut 3) — le scrollport ne porte plus `pt-2` : `position: sticky`
   * n'accepte de repère qu'à la boîte de PADDING de son ascendant défilant,
   * jamais à une marge d'enfant, donc c'est désormais la seule façon d'ouvrir
   * l'espace sans décaler le point où l'en-tête colle. Voir le doc-comment
   * de `LensSection`.
   */
  test('la jonction — y compris pour la PREMIÈRE section — vaut la cote `list.row.marginVertical`, jamais un littéral', () => {
    expect(html).toContain(`margin-top:${lentilleTokens.list.row.marginVertical}px`);

    const suivante = renderToStaticMarkup(
      <LensSection id="lentille.yesterday">
        <li data-row="c2">rangée</li>
      </LensSection>,
    );
    expect(suivante).toContain(`margin-top:${lentilleTokens.list.row.marginVertical}px`);
  });
});

/**
 * LA SECTION REPLIÉE DIT CE QU'ELLE CACHE (#8694). `pinned` reçoit un pliage
 * de la liste : l'en-tête devient un bouton accordéon, repliée la section
 * retire ses rangées et porte à côté du chevron la pastille de leurs
 * non-lus ; dépliée, aucune pastille — les rangées la portent déjà.
 */
describe('le pliage d’une section (#8694)', () => {
  const noop = () => {};

  test('repliée avec 12 non-lus : un bouton accordéon fermé, la pastille, aucune rangée', () => {
    const html = renderToStaticMarkup(
      <LensSection id="pinned" fold={{ folded: true, unread: 12, onToggle: noop }}>
        <li data-row="c1">rangée</li>
      </LensSection>,
    );
    expect(html).toMatch(/<h2[^>]*data-sticker="pinned"[^>]*><button/);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Épingles, repliée, 12 messages non lus"');
    expect(html).toContain('data-unread="12"');
    expect(html).not.toContain('data-row');
  });

  test('la pastille précède le chevron — elle est À CÔTÉ de lui, au bout de la ligne', () => {
    const html = renderToStaticMarkup(<LensSticker id="pinned" fold={{ folded: true, unread: 3, onToggle: noop }} />);
    expect(html.indexOf('data-unread')).toBeGreaterThan(html.indexOf('Épingles'));
    expect(html.indexOf('data-unread')).toBeLessThan(html.indexOf('<svg'));
  });

  test('au-delà de 99, l’œil lit « 99+ », le lecteur d’écran le nombre exact', () => {
    const html = renderToStaticMarkup(<LensSticker id="pinned" fold={{ folded: true, unread: 4312, onToggle: noop }} />);
    expect(html).toContain('>99+</span>');
    expect(html).toContain('4312 messages non lus');
  });

  test('repliée sans non-lus : aucune pastille, le nom dit l’état seul', () => {
    const html = renderToStaticMarkup(<LensSticker id="pinned" fold={{ folded: true, unread: 0, onToggle: noop }} />);
    expect(html).not.toContain('data-unread');
    expect(html).toContain('aria-label="Épingles, repliée"');
  });

  test('dépliée : les rangées sont là, aucune pastille sur l’en-tête', () => {
    const html = renderToStaticMarkup(
      <LensSection id="pinned" fold={{ folded: false, unread: 0, onToggle: noop }}>
        <li data-row="c1">rangée</li>
      </LensSection>,
    );
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="Épingles, dépliée"');
    expect(html).not.toContain('data-unread');
    expect(html).toContain('data-row="c1"');
  });

  test('le chevron pointe vers l’avant replié (retourné en arabe), vers le bas déplié', () => {
    const folded = renderToStaticMarkup(<LensSticker id="pinned" fold={{ folded: true, unread: 0, onToggle: noop }} />);
    const open = renderToStaticMarkup(<LensSticker id="pinned" fold={{ folded: false, unread: 0, onToggle: noop }} />);
    expect(folded).toMatch(/<svg[^>]*class="[^"]*-rotate-90 rtl:rotate-90"/);
    expect(open).not.toContain('rotate');
  });
});

/**
 * TOUTE SECTION SE REPLIE (#10103) — catégories et sections par date
 * comprises. L'en-tête est un VRAI bouton accordéon : il nomme la liste qu'il
 * commande (`aria-controls`), offre une cible de 44 px au doigt, et le
 * dépliage qu'un GESTE vient de provoquer s'anime — jamais la première
 * peinture, et jamais sous `prefers-reduced-motion`.
 */
describe('le pliage de toute section (#10103)', () => {
  const noop = () => {};

  for (const id of ['lentille.today', 'lentille.yesterday', 'lentille.thisWeek', 'lentille.older', 'pinned'] as const) {
    test(`${id} : le bouton commande la liste de ses rangées (aria-controls → id)`, () => {
      const html = renderToStaticMarkup(
        <LensSection id={id} fold={{ folded: false, unread: 0, onToggle: noop }}>
          <li data-row="c1">rangée</li>
        </LensSection>,
      );
      const controls = /aria-controls="([^"]+)"/.exec(html)?.[1];
      expect(controls).toBeDefined();
      expect(html).toContain(`<ul id="${controls}"`);
    });
  }

  test('repliée, la liste commandée existe encore — vide et masquée : aria-controls ne pointe jamais dans le vide', () => {
    const html = renderToStaticMarkup(
      <LensSection id="lentille.older" fold={{ folded: true, unread: 0, onToggle: noop }}>
        <li data-row="c1">rangée</li>
      </LensSection>,
    );
    const controls = /aria-controls="([^"]+)"/.exec(html)?.[1];
    expect(html).toMatch(new RegExp(`<ul id="${controls}" hidden=""></ul>`));
    expect(html).not.toContain('data-row');
  });

  test('la cible du bouton fait au moins 44 px de haut', () => {
    const html = renderToStaticMarkup(<LensSticker id="lentille.today" fold={{ folded: false, unread: 0, onToggle: noop }} />);
    expect(html).toMatch(/<button[^>]*style="[^"]*min-height:44px/);
  });

  test('une catégorie porte le nom que l’utilisateur lui a donné, dans l’en-tête et dans le nom lu', () => {
    const html = renderToStaticMarkup(
      <LensSticker id="category:cat-1" category={{ name: 'Travail' }} fold={{ folded: true, unread: 2, onToggle: noop }} />,
    );
    expect(html).toContain('data-sticker="category:cat-1"');
    expect(html).toContain('>Travail</span>');
    expect(html).toContain('aria-label="Travail, repliée, 2 messages non lus"');
  });

  test('le dépliage qu’un geste vient de provoquer s’anime ; la première peinture, jamais', () => {
    const animated = renderToStaticMarkup(
      <LensSection id="lentille.today" fold={{ folded: false, unread: 0, onToggle: noop, animate: true }}>
        <li data-row="c1">rangée</li>
      </LensSection>,
    );
    const still = renderToStaticMarkup(
      <LensSection id="lentille.today" fold={{ folded: false, unread: 0, onToggle: noop }}>
        <li data-row="c1">rangée</li>
      </LensSection>,
    );
    expect(animated).toContain('data-section-unfolding=""');
    expect(still).not.toContain('data-section-unfolding');
  });

  test('le chevron tourne sous mouvement permis seulement', () => {
    const html = renderToStaticMarkup(<LensSticker id="lentille.today" fold={{ folded: true, unread: 0, onToggle: noop }} />);
    expect(html).toMatch(/<svg[^>]*class="[^"]*motion-safe:transition-transform/);
  });
});

describe('la feuille du dépliage (#10103)', () => {
  const css = readFileSync(new URL('../styles/lens-section.css', import.meta.url), 'utf8');

  test('une animation COURTE, sur l’opacité et la transformation seules — rien qui remette la liste en page', () => {
    const keyframes = /@keyframes lens-section-unfold\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(keyframes).toContain('opacity');
    expect(keyframes).toContain('transform');
    expect(keyframes).not.toMatch(/height|margin|padding|top:/);
    const motion = readFileSync(new URL('../styles/kit-motion.css', import.meta.url), 'utf8');
    const token = /animation:\s*lens-section-unfold\s+var\((--motion-[a-z-]+-duration)\)\s+var\(--motion-[a-z]+\)/.exec(css)?.[1] ?? '';
    const duration = Number(new RegExp(`${token}:\\s*(\\d+)ms`).exec(motion)?.[1]);
    expect(token).not.toBe('');
    expect(duration).toBeGreaterThan(0);
    expect(duration).toBeLessThanOrEqual(200);
  });

  test('prefers-reduced-motion la coupe', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*animation:\s*none/);
  });
});
