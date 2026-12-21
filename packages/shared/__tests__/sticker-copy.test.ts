import { describe, expect, it } from 'vitest';

import { STICKER_SEMANTICS_LIMITS, encodeStickerCopy, parseStickerCopy, parseStickerSemantics } from '../types/sticker-copy';

describe('le lien de copie d’un sticker', () => {
  it('un Instant copié puis collé revient avec ses valeurs', () => {
    const sticker = { templateId: 'cat.instants.heure-cadran', slots: { time: '18:42', place: 'Gare de Lyon & co' } };
    const link = encodeStickerCopy(sticker)!;
    expect(link.startsWith('meeshy-sticker:cat.instants.heure-cadran?')).toBe(true);
    expect(parseStickerCopy(link)).toEqual(sticker);
  });

  it('le lien se trouve au milieu d’un texte collé', () => {
    expect(parseStickerCopy('regarde ça meeshy-sticker:mee.salut ok')).toEqual({ templateId: 'mee.salut' });
  });

  it('un sticker sans gabarit n’a pas de lien', () => {
    expect(encodeStickerCopy({})).toBeNull();
    expect(encodeStickerCopy({ templateId: '<script>' })).toBeNull();
  });

  it.each(['bonjour', 'meeshy-sticker:', 'meeshy-sticker:../../etc', `meeshy-sticker:${'a'.repeat(65)}`])('« %s » ne se colle pas comme sticker', (text) => {
    expect(parseStickerCopy(text)).toBeNull();
  });

  it('une valeur mal encodée ou une clé forgée est omise, le sticker reste', () => {
    expect(parseStickerCopy('meeshy-sticker:cat.a.b?time=%E0%A4%A&Bad-Key=x&place=Lyon')).toEqual({ templateId: 'cat.a.b', slots: { place: 'Lyon' } });
  });
});

describe('la sémantique gardée avec un sticker de « Mes stickers »', () => {
  it('garde gabarit, valeurs, humeur, catégorie, mots-clés et titres par langue', () => {
    const input = {
      templateId: 'cat.instants.heure-cadran',
      slots: { time: '18:42' },
      mood: 'cool',
      category: 'temps',
      keywords: { fr: ['Heure', 'il est tard', 'heure'], en: ['time'] },
      titles: { fr: 'Heure', en: 'Time' },
    };
    expect(parseStickerSemantics(input)).toEqual({ ...input, keywords: { fr: ['heure', 'il est tard'], en: ['time'] } });
  });

  it('chaque champ hors borne est omis, jamais tronqué', () => {
    const parsed = parseStickerSemantics({
      templateId: 'x'.repeat(65),
      mood: 'inventée',
      category: 'Pas Une Clé',
      keywords: { fr: ['ok', 'k'.repeat(STICKER_SEMANTICS_LIMITS.maxKeywordLength + 1)], xx: ['ignoré'] },
      titles: { en: 't'.repeat(STICKER_SEMANTICS_LIMITS.maxTitleLength + 1) },
      autre: 'champ forgé',
    });
    expect(parsed).toEqual({ keywords: { fr: ['ok'] } });
  });

  it('les mots-clés sont bornés par langue', () => {
    const many = Array.from({ length: 40 }, (_, i) => `mot${i}`);
    expect(parseStickerSemantics({ keywords: { fr: many } })?.keywords?.fr).toHaveLength(STICKER_SEMANTICS_LIMITS.maxKeywordsPerLanguage);
  });

  it('garde la moitié d’un sticker à deux : sa clé et son rôle', () => {
    expect(parseStickerSemantics({ templateId: 'cat.animes.duo-calin-a', duo: { key: 'calin', role: 'a' } })).toEqual({
      templateId: 'cat.animes.duo-calin-a',
      duo: { key: 'calin', role: 'a' },
    });
    expect(parseStickerSemantics({ duo: { key: 'lune', role: 'fusion' } })?.duo).toEqual({ key: 'lune', role: 'fusion' });
  });

  it.each([{ key: 'calin', role: 'c' }, { key: 'Pas Une Clé', role: 'a' }, { key: 'k'.repeat(41), role: 'b' }, 'calin'])('un duo forgé %j est omis', (duo) => {
    expect(parseStickerSemantics({ templateId: 'cat.animes.duo-calin-a', duo })).toEqual({ templateId: 'cat.animes.duo-calin-a' });
  });

  it.each([null, 'texte', [], {}, { mood: 'nope' }])('%j ne porte aucune sémantique', (input) => {
    expect(parseStickerSemantics(input)).toBeNull();
  });
});
