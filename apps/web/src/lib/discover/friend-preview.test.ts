import { describe, expect, test } from 'bun:test';

import { friendPreviewPillsOf, previewFreshnessOf, previewLineOf } from './friend-preview';

/** L'aperçu d'un ami (#22495, B1) : ses pastilles et la fraîcheur de sa position, seulement ce qui est servi. */

const listening = { glyph: '🎵', text: 'Écoute de la musique' };

describe('les pastilles de l’aperçu (B1)', () => {
  test('rien de servi : aucune pastille', () => {
    expect(friendPreviewPillsOf({ language: 'fr', distance: null, batteryLevel: undefined, listening: undefined })).toEqual([]);
  });

  test('dans l’ordre d’iOS : distance, batterie, écoute', () => {
    const pills = friendPreviewPillsOf({ language: 'fr', distance: 'à 3,2 km', batteryLevel: 18, listening });
    expect(pills.map((pill) => pill.key)).toEqual(['distance', 'battery', 'listening']);
    expect(pills[0]?.text).toBe('à 3,2 km');
    expect(pills[2]?.text).toBe('🎵 Écoute de la musique');
  });

  test('la batterie s’écrit « 18 % », le pourcentage de la langue, sans mot de plus', () => {
    const battery = (language: 'fr' | 'en' | 'de' | 'ar', level: number) =>
      friendPreviewPillsOf({ language, distance: null, batteryLevel: level, listening: undefined })[0]?.text.replace(/[  ]/g, ' ');
    expect(battery('fr', 18)).toBe('18 %');
    expect(battery('en', 18)).toBe('18%');
    expect(battery('de', 64)).toBe('64 %');
    expect(battery('fr', 140)).toBe('100 %');
    expect(battery('fr', -3)).toBe('0 %');
  });

  test('une distance vide ne fait pas de pastille', () => {
    expect(friendPreviewPillsOf({ language: 'fr', distance: '', batteryLevel: undefined, listening: undefined })).toEqual([]);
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

describe('la ligne « cercle · lieu · fraîcheur » (B1)', () => {
  test('les trois quand sa position est partagée', () => {
    expect(previewLineOf({ circle: 'Proche', place: 'À un quartier près', freshness: 'il y a 4 min' })).toBe('Proche · À un quartier près · il y a 4 min');
  });

  test('sans position partagée, le cercle seul ; sans rien, aucune ligne', () => {
    expect(previewLineOf({ circle: 'Sang', place: null, freshness: null })).toBe('Sang');
    expect(previewLineOf({ circle: null, place: null, freshness: null })).toBeNull();
  });
});
