import { beforeAll, describe, expect, test } from 'bun:test';

import type { SleepState } from '@meeshy/shared/types/sleep';

import { loadSleepCatalog } from '@/lib/i18n-sleep-catalog';

import { sleepAnnouncementText, sleepClockText, sleepHeadline } from './sleep-view';

/**
 * CE QUE LE SOMMEIL DIT (#18740, TEL-04) — « Dort depuis 23:40 », « Réveillé·e depuis 7:05 », à l'horloge et au format
 * de la LOCALE du lecteur (épinglée ici pour ne pas dépendre du poste) ; l'annonce du réveil est neutre, nommée ou non.
 */

beforeAll(async () => {
  await Promise.all([loadSleepCatalog('fr'), loadSleepCatalog('en')]);
});

const PARIS = { timeZone: 'Europe/Paris' } as const;

const state = (overrides: Partial<SleepState> = {}): SleepState => ({
  userId: 'b'.repeat(24),
  state: 'asleep',
  since: '2026-11-29T22:40:00.000Z',
  source: 'inferred',
  expiresAt: '2026-11-30T14:45:00.000Z',
  ...overrides,
});

describe('sleepClockText', () => {
  test('l’heure seule, au format de la locale', () => {
    expect(sleepClockText('fr', '2026-11-29T22:40:00.000Z', PARIS)).toBe('23:40');
    expect(sleepClockText('en', '2026-11-30T06:05:00.000Z', PARIS)).toBe('7:05 AM');
  });
});

describe('sleepHeadline', () => {
  test('endormi·e : « Dort depuis 23:40 »', () => {
    expect(sleepHeadline(state(), 'fr', PARIS)).toBe('Dort depuis 23:40');
  });

  test('réveillé·e : « Réveillé·e depuis 7:05 », et en anglais « Awake since 7:05 AM »', () => {
    const awake = state({ state: 'awake', since: '2026-11-30T06:05:00.000Z' });
    expect(sleepHeadline(awake, 'fr', PARIS)).toBe('Réveillé·e depuis 7:05');
    expect(sleepHeadline(awake, 'en', PARIS)).toBe('Awake since 7:05 AM');
  });
});

describe('sleepAnnouncementText', () => {
  const announcement = { kind: 'woke', at: '2026-11-30T06:05:00.000Z' } as const;

  test('nommée : « Awa : réveil à 7:05 », jamais genrée', () => {
    expect(sleepAnnouncementText('fr', { name: 'Awa', announcement, ...PARIS })).toBe('Awa : réveil à 7:05');
  });

  test('sans nom connu : une personne proche, sans identité', () => {
    expect(sleepAnnouncementText('fr', { name: null, announcement, ...PARIS })).toBe('Une personne proche : réveil à 7:05');
  });
});
