import { beforeAll, describe, expect, test } from 'bun:test';

import { loadLocalTimeCatalog } from '@/lib/i18n-local-time-catalog';

import { localTimeAnnouncementText, localTimeCity, localTimeDetail, localTimeHeadline, shownLocalTimeZone, utcOffsetLabel } from './local-time-view';

/**
 * CE QUE L'HEURE LOCALE D'UN AMI DIT (#18739, TEL-03) — lois pures. Elle ne se montre que quand son décalage diffère du
 * mien À L'INSTANT (`timeZonesDiffer` de `@meeshy/shared`, jamais réécrite ici) ; elle se dit dans la langue du lecteur,
 * à la minute près ; la ville d'une annonce est le dernier segment de l'identifiant IANA.
 */

const NOW = Date.parse('2026-11-30T18:10:00.000Z');
const LRI = '⁦';
const PDI = '⁩';

beforeAll(async () => {
  await Promise.all([loadLocalTimeCatalog('fr'), loadLocalTimeCatalog('en'), loadLocalTimeCatalog('ar')]);
});

describe('shownLocalTimeZone', () => {
  test('un fuseau dont le décalage diffère du mien se montre', () => {
    expect(shownLocalTimeZone({ mine: 'Europe/Paris', theirs: 'Asia/Tokyo', now: NOW })).toBe('Asia/Tokyo');
  });

  test('deux identifiants différents, même décalage à l’instant : rien', () => {
    expect(shownLocalTimeZone({ mine: 'Europe/Paris', theirs: 'Europe/Berlin', now: NOW })).toBeNull();
  });

  test('l’été et l’hiver se lisent à l’instant : Londres et Lisbonne ne diffèrent jamais, Londres et Paris toujours', () => {
    expect(shownLocalTimeZone({ mine: 'Europe/London', theirs: 'Europe/Lisbon', now: Date.parse('2026-07-01T12:00:00Z') })).toBeNull();
    expect(shownLocalTimeZone({ mine: 'Europe/London', theirs: 'Europe/Paris', now: Date.parse('2026-07-01T12:00:00Z') })).toBe('Europe/Paris');
  });

  test('un fuseau illisible, le mien ou le sien, ne se montre jamais', () => {
    expect(shownLocalTimeZone({ mine: null, theirs: 'Asia/Tokyo', now: NOW })).toBeNull();
    expect(shownLocalTimeZone({ mine: 'Europe/Paris', theirs: 'Mars/Olympus', now: NOW })).toBeNull();
    expect(shownLocalTimeZone({ mine: 'Europe/Paris', theirs: null, now: NOW })).toBeNull();
  });
});

describe('les mots', () => {
  test('la ville est le dernier segment, ses tirets bas deviennent des espaces', () => {
    expect(localTimeCity('Asia/Tokyo')).toBe('Tokyo');
    expect(localTimeCity('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
    expect(localTimeCity('UTC')).toBe('UTC');
  });

  test('le décalage se dit en heures, et en minutes quand il en a', () => {
    expect(utcOffsetLabel(540)).toBe('UTC+9');
    expect(utcOffsetLabel(330)).toBe('UTC+5:30');
    expect(utcOffsetLabel(-180)).toBe('UTC-3');
    expect(utcOffsetLabel(-570)).toBe('UTC-9:30');
    expect(utcOffsetLabel(0)).toBe('UTC');
  });

  test('l’en-tête : « Il est 3:10 chez Awa », à l’heure de Tokyo, dans la langue du lecteur', () => {
    expect(localTimeHeadline('fr', { name: 'Awa', timeZone: 'Asia/Tokyo', now: NOW })).toBe('Il est 3:10 chez Awa');
    expect(localTimeHeadline('en', { name: 'Awa', timeZone: 'Asia/Tokyo', now: NOW })).toBe('It’s 3:10 AM for Awa');
  });

  test('la fiche et le profil : « 3:10 (UTC+9) », le décalage isolé pour un sens de lecture de droite à gauche', () => {
    expect(localTimeDetail('fr', { timeZone: 'Asia/Tokyo', now: NOW })).toBe(`3:10 (${LRI}UTC+9${PDI})`);
    expect(localTimeDetail('ar', { timeZone: 'Asia/Tokyo', now: NOW })).toContain(`${LRI}UTC+9${PDI}`);
  });

  test('l’annonce : la ville, et le nom quand on le connaît', () => {
    expect(localTimeAnnouncementText('fr', { name: 'Awa', timeZone: 'Asia/Tokyo' })).toBe('Awa est maintenant à l’heure de Tokyo');
    expect(localTimeAnnouncementText('fr', { name: null, timeZone: 'America/New_York' })).toBe('Un Ami est maintenant à l’heure de New York');
  });
});
