import { describe, expect, test } from 'bun:test';

import { bandOccupant } from './composer-field-band';

/**
 * LA BANDE AU-DESSUS DU CHAMP N'A QU'UN OCCUPANT (#24424, jumelle de `ComposerFieldBandOccupant.resolve`, iOS :
 * « jamais deux bandes empilées », #22708).
 */
const at = (overrides: Partial<Parameters<typeof bandOccupant>[0]> = {}) =>
  bandOccupant({ recording: false, panelOpen: false, mentionsOpen: false, languageAsked: false, wandOpen: false, translationOffered: false, emojiRailOpen: false, ...overrides });

describe('l’occupant de la bande', () => {
  test('rien d’ouvert : la bande est vide', () => {
    expect(at()).toBe('empty');
  });

  test('la baguette ou le rail d’emojis, jamais les deux : le dernier outil ouvert l’emporte côté hôte, la baguette ici', () => {
    expect(at({ wandOpen: true })).toBe('wand');
    expect(at({ emojiRailOpen: true })).toBe('emojiRail');
    expect(at({ wandOpen: true, emojiRailOpen: true })).toBe('wand');
  });

  test('panneau (+) ouvert ou prise en cours : la bande est vide, quoi qu’on ait ouvert', () => {
    expect(at({ panelOpen: true, wandOpen: true })).toBe('empty');
    expect(at({ recording: true, emojiRailOpen: true })).toBe('empty');
  });

  test('l’offre de traduire la conversation passe après le détail d’une protection, avant les emojis (#26427)', () => {
    expect(at({ translationOffered: true })).toBe('translationOffer');
    expect(at({ translationOffered: true, emojiRailOpen: true })).toBe('translationOffer');
    expect(at({ translationOffered: true, wandOpen: true })).toBe('wand');
    expect(at({ translationOffered: true, recording: true })).toBe('empty');
    expect(at({ translationOffered: true, panelOpen: true })).toBe('empty');
  });

  test('les mentions et la question de langue passent avant l’offre : elles ont leur propre couche, l’offre attend', () => {
    expect(at({ translationOffered: true, mentionsOpen: true })).toBe('empty');
    expect(at({ translationOffered: true, languageAsked: true })).toBe('empty');
    expect(at({ mentionsOpen: true, wandOpen: true })).toBe('wand');
    expect(at({ mentionsOpen: true, emojiRailOpen: true })).toBe('emojiRail');
  });
});
