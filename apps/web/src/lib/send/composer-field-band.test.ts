import { describe, expect, test } from 'bun:test';

import { bandOccupant } from './composer-field-band';

/**
 * LA BANDE AU-DESSUS DU CHAMP N'A QU'UN OCCUPANT (#24424, jumelle de `ComposerFieldBandOccupant.resolve`, iOS :
 * « jamais deux bandes empilées », #22708).
 */
const at = (overrides: Partial<Parameters<typeof bandOccupant>[0]> = {}) =>
  bandOccupant({ recording: false, panelOpen: false, wandOpen: false, emojiRailOpen: false, ...overrides });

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
});
