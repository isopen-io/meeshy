import { describe, expect, test } from 'bun:test';

import { friendPreviewPillsOf, previewFreshnessOf } from './friend-preview';

/** L'aperçu d'un ami (#22495, B1) : ses pastilles et la fraîcheur de sa position, seulement ce qui est servi. */

const listening = { glyph: '🎵', text: 'Écoute de la musique' };

describe('les pastilles de l’aperçu (B1)', () => {
  test('rien de servi : aucune pastille', () => {
    expect(friendPreviewPillsOf({ language: 'fr', distance: null, listening: undefined })).toEqual([]);
  });

  test('dans l’ordre d’iOS : distance, écoute', () => {
    const pills = friendPreviewPillsOf({ language: 'fr', distance: 'à 3,2 km', listening });
    expect(pills.map((pill) => pill.key)).toEqual(['distance', 'listening']);
    expect(pills[0]?.text).toBe('à 3,2 km');
    expect(pills[1]?.text).toBe('🎵 Écoute de la musique');
  });

  test('la batterie n’a pas de pastille : l’avatar la porte déjà, elle ne se montre qu’une fois (#24048)', () => {
    const keys: readonly string[] = friendPreviewPillsOf({ language: 'fr', distance: 'à 3,2 km', listening }).map((pill) => pill.key);
    expect(keys).not.toContain('battery');
  });

  test('la distance s’écrit au chiffre seul derrière son glyphe, sans « à » (#24044) ; « tout près » n’a pas de chiffre et reste', () => {
    const text = (distance: string, distanceFigure: string | null) => friendPreviewPillsOf({ language: 'fr', distance, distanceFigure, listening: undefined })[0]?.text;
    expect(text('à 3,2 km', '3,2 km')).toBe('3,2 km');
    expect(text('tout près', null)).toBe('tout près');
  });

  test('une distance vide ne fait pas de pastille', () => {
    expect(friendPreviewPillsOf({ language: 'fr', distance: '', listening: undefined })).toEqual([]);
  });
});

describe('la fraîcheur de sa position (B1)', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');

  test('forme courte : « il y a 4 min »', () => {
    expect(previewFreshnessOf('fr', now - 4 * 60_000, now)?.replace(/ /g, ' ')).toBe('il y a 4 min');
  });

  test('sous la minute : « maintenant » ; au-delà d’une heure, en heures', () => {
    expect(previewFreshnessOf('fr', now - 20_000, now)).toBe('maintenant');
    expect(previewFreshnessOf('fr', now - 2 * 3_600_000, now)?.replace(/ /g, ' ')).toBe('il y a 2 h');
  });

  test('une date illisible ne s’écrit pas', () => {
    expect(previewFreshnessOf('fr', Number.NaN, now)).toBeNull();
  });
});
