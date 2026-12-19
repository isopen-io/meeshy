import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { LARGE_TITLE_SLOT, LargeTitle } from './large-title';
import { LIST_HEADER_DOORS, LIST_TITLE } from './list-header';

/**
 * **LE GRAND TITRE NE CÈDE SA PLACE À RIEN** (#24573, directive porteur du
 * 2026-12-18 : « la barre header où on lit Chats et Feeds avec les boutons à
 * droite doit toujours rester visible »). Ce composant n'a plus d'état : il ne
 * reçoit ni `pinned` ni le corpus du rail, donc il ne peut ni s'effacer ni
 * quitter l'arbre d'accessibilité. La bande compacte a sa rangée
 * (`pinned-rail-band.tsx`).
 */
describe('le grand titre reste lisible et annoncé (#24573)', () => {
  test('ni opacité, ni aria-hidden, ni inert : rien ne l’efface', () => {
    const html = renderToStaticMarkup(<LargeTitle title="Chats" />);
    expect(html).toMatch(/<h1[^>]*>Chats<\/h1>/);
    expect(html).not.toContain('aria-hidden');
    expect(html).not.toContain('inert');
    expect(html).not.toContain('opacity');
  });

  test('aucun rail dans le créneau du titre', () => {
    const html = renderToStaticMarkup(<LargeTitle title="Chats" />);
    expect(html).not.toContain('data-rail');
  });

  test('le créneau garde la hauteur des portes : la rangée d’en-tête ne change pas de hauteur', () => {
    expect(LARGE_TITLE_SLOT).toBe(44);
    expect(renderToStaticMarkup(<LargeTitle title="Chats" />)).toMatch(new RegExp(`data-title-slot[^>]*min-height:${LARGE_TITLE_SLOT}px`));
  });
});

describe('le grand titre rétrécit plutôt que de se couper (#9221)', () => {
  test('comme `minimumScaleFactor(0.55)` iOS : la taille suit la place et la longueur du titre, de 55 % à 100 % du grand titre', () => {
    const html = renderToStaticMarkup(<LargeTitle title="Meeshy Chats" />);
    expect(html).toMatch(/data-title-slot[^>]*container-type:inline-size/);
    expect(html).toContain('--title-chars:12');
    expect(html).toContain(
      'font-size:clamp(calc(var(--ios-text-large-title) * 0.55), calc(100cqi / (var(--title-chars) * 0.6)), var(--ios-text-large-title))',
    );
  });

  /* LA CHASSE ESTIMÉE NE DOIT PAS ÊTRE PLUS ÉTROITE QUE LE GRAS RENDU (#10101).
     À 0,56 em par caractère, la taille calculée pour 162 px de créneau (la
     liste du cadre côte à côte à sa largeur minimale, 20rem) rendait
     « Meeshy Chats » sur 168 px dans Chromium (gras de repli Arial/Liberation,
     0,582 em par caractère mesuré) : « Meeshy Ch… ». La troncature n'est
     qu'un dernier recours ; l'estimation garde donc une marge sur le gras le
     plus large mesuré. */
  test('la chasse estimée couvre le gras le plus large mesuré : le titre rétrécit au lieu de se couper', () => {
    const MEASURED_BOLD_EM_PER_CHAR = 0.582;
    const html = renderToStaticMarkup(<LargeTitle title="Meeshy Chats" />);
    const estimate = Number(/var\(--title-chars\) \* ([\d.]+)\)/.exec(html)?.[1]);
    expect(estimate).toBeGreaterThanOrEqual(MEASURED_BOLD_EM_PER_CHAR);
  });
});

/**
 * **« CHATS » TIENT ENTIER À CÔTÉ DES QUATRE PORTES D'iOS, À 375 PX COMME À 320** (#21315).
 *
 * Le titre court a rendu la place de deux portes — la carte et les amis ; la
 * porte « Ma Légende » est partie depuis (#21704, l'échelle flottante la porte). Le
 * témoin refait le calcul de la feuille (`clamp(55 %, 100cqi / (n × 0,6), 100 %)`)
 * sur la géométrie DÉCLARÉE de l'en-tête de la liste (`px-4`, portes de 44,
 * écarts de 4), puis mesure le titre à la chasse du gras le plus large relevé
 * (0,582 em par caractère, #10101) : il doit tenir dans son créneau, sans
 * troncature, à sa taille pleine sur un téléphone de 375 px.
 */
describe('« Chats » tient à côté des quatre portes de l’en-tête (#21315, #21704)', () => {
  const LARGE_TITLE_PX = 28;
  const MEASURED_BOLD_EM_PER_CHAR = 0.582;
  const HEADER_PADDING_PX = 16 * 2;
  const DOOR_PX = 44;
  const GAP_PX = 4;

  const slotWidth = (frame: number): number => frame - HEADER_PADDING_PX - LIST_HEADER_DOORS * (DOOR_PX + GAP_PX);
  const fontSize = (slot: number, title: string, estimate: number): number =>
    Math.min(LARGE_TITLE_PX, Math.max(LARGE_TITLE_PX * 0.55, slot / (title.length * estimate)));
  const estimateOf = (title: string): number => {
    const html = renderToStaticMarkup(<LargeTitle title={title} />);
    expect(html).toContain(`--title-chars:${title.length}`);
    return Number(/var\(--title-chars\) \* ([\d.]+)\)/.exec(html)?.[1]);
  };

  test('l’en-tête de la liste porte bien quatre portes de 44 et le titre « Chats »', () => {
    expect(LIST_TITLE).toBe('Chats');
    expect(LIST_HEADER_DOORS).toBe(4);
  });

  test('à 375, 384 (la colonne de 24rem) et 320 px, le titre rendu tient dans son créneau', () => {
    [375, 384, 320].forEach((frame) => {
      const slot = slotWidth(frame);
      const size = fontSize(slot, LIST_TITLE, estimateOf(LIST_TITLE));
      expect({ frame, fits: LIST_TITLE.length * MEASURED_BOLD_EM_PER_CHAR * size <= slot }).toEqual({ frame, fits: true });
    });
  });

  test('à 375 px comme à 320 px, « Chats » garde sa taille pleine', () => {
    expect(slotWidth(375)).toBe(151);
    expect(fontSize(slotWidth(375), LIST_TITLE, estimateOf(LIST_TITLE))).toBe(LARGE_TITLE_PX);
    expect(fontSize(slotWidth(320), LIST_TITLE, estimateOf(LIST_TITLE))).toBe(LARGE_TITLE_PX);
  });
});
