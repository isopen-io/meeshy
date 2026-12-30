import { describe, expect, test } from 'bun:test';

import { decodePublicProfile } from '@/lib/api/public-profile';

import { keepOwnVitrine, overOwnVitrine } from './served-vitrine';

const WIRE = { id: 'u-kwame', username: 'kwame', displayName: 'Kwame' } as const;

describe('la vitrine d’un autre : ce que la passerelle sert, rien de plus (#19337)', () => {
  test('une voix publique passe avec son échantillon et sa durée', () => {
    expect(decodePublicProfile({ ...WIRE, voicePublic: true, voiceSampleUrl: 'https://static.test/v.webm', voiceSampleDurationMs: 4200 })).toMatchObject({
      voicePublic: true,
      voiceSampleUrl: 'https://static.test/v.webm',
      voiceSampleDurationMs: 4200,
    });
  });

  test('une voix non publique ne laisse passer aucun échantillon, même si la charge en porte un', () => {
    const decoded = decodePublicProfile({ ...WIRE, voicePublic: false, voiceSampleUrl: 'https://static.test/v.webm', voiceSampleDurationMs: 4200 });
    expect(JSON.stringify(decoded)).not.toContain('voice');
  });

  test('langues, ville et fuseau servis passent ; les entrées illisibles tombent', () => {
    expect(decodePublicProfile({ ...WIRE, languages: ['fr', '', 42, 'en'], city: 'Lyon', timezone: 'Europe/Paris' })).toMatchObject({
      languages: ['fr', 'en'],
      city: 'Lyon',
      timezone: 'Europe/Paris',
    });
  });

  test('rien de servi, ou servi vide : aucune clé, jamais une valeur fabriquée', () => {
    expect(Object.keys(decodePublicProfile(WIRE) ?? {})).toEqual(Object.keys(decodePublicProfile({ ...WIRE, languages: [], city: ' ', timezone: null }) ?? {}));
    expect(decodePublicProfile({ ...WIRE, languages: 'fr' })?.languages).toBeUndefined();
  });

  test('le cercle de sa ville est SON réglage : il n’entre jamais', () => {
    expect('cityCircle' in (decodePublicProfile({ ...WIRE, city: 'Lyon', cityCircle: 'CLOSE' }) ?? {})).toBe(false);
  });
});

describe('ma vitrine après une modification du profil', () => {
  test('une réponse qui ne sert ni ville ni voix garde celles du cache', () => {
    expect(keepOwnVitrine<{ city?: string; bio: string }>({ bio: 'neuve' }, { city: 'Dakar' })).toEqual({ bio: 'neuve', city: 'Dakar' });
  });

  test('une réponse qui en sert une fait foi : une voix retirée ne revient pas du cache', () => {
    expect(keepOwnVitrine({ voicePublic: false }, { voicePublic: true, voiceSampleUrl: 'https://static.test/v.webm' })).toEqual({ voicePublic: false });
  });
});

describe('un instantané posé sur mon cache (#19399)', () => {
  const held = { city: 'Dakar', cityCircle: 'FRIEND', voicePublic: true, voiceSampleUrl: 'https://static.test/v.webm' } as const;

  test('une clé absente garde la mienne', () => {
    expect(overOwnVitrine(held, { username: 'aissa' })).toEqual(held);
  });

  test('`null` efface, une valeur remplace', () => {
    expect(overOwnVitrine(held, { city: null, voicePublic: false })).toEqual({ cityCircle: 'FRIEND', voicePublic: false, voiceSampleUrl: 'https://static.test/v.webm' });
    expect(overOwnVitrine(held, { city: 'Lisbonne' }).city).toBe('Lisbonne');
  });
});
