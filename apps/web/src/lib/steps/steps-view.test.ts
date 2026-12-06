import { beforeAll, describe, expect, test } from 'bun:test';

import type { ActivityState } from '@meeshy/shared/types/activity';

import { loadStepsCatalog } from '@/lib/i18n-steps-catalog';

import { isStepsStateShown, stepsConsentView, stepsSpoken, stepsText } from './steps-view';

/**
 * CE QUE « MES PAS DU JOUR » DISENT (#18750, SAN-04) — « 6 400 pas · 4,2 km aujourd'hui », « 6 400 pas aujourd'hui »
 * sans distance, les nombres au format de la LOCALE du lecteur ; la forme lue nomme l'unité en toutes lettres. Un état
 * expiré, ou dont le jour n'est plus « aujourd'hui » chez l'émetteur (passé son minuit local), ne se dit pas.
 */

beforeAll(async () => {
  await Promise.all((['fr', 'en', 'ar'] as const).map((language) => loadStepsCatalog(language)));
});

const state = (overrides: Partial<ActivityState> = {}): ActivityState => ({
  userId: 'b'.repeat(24),
  day: '2026-12-04',
  steps: 6400,
  distanceMeters: 4200,
  updatedAt: '2026-12-04T15:20:00.000Z',
  expiresAt: '2026-12-05T01:00:00.000Z',
  ...overrides,
});

const withoutDistance = (): ActivityState => {
  const { distanceMeters: _omitted, ...rest } = state();
  return rest;
};

const NBSP = /[  ]/g;

describe('le texte', () => {
  test('en français : « 6 400 pas · 4,2 km aujourd’hui », et sans distance « 6 400 pas aujourd’hui »', () => {
    expect(stepsText(state(), 'fr').replace(NBSP, ' ')).toBe('6 400 pas · 4,2 km aujourd’hui');
    expect(stepsText(withoutDistance(), 'fr').replace(NBSP, ' ')).toBe('6 400 pas aujourd’hui');
  });

  test('en anglais, le séparateur et la décimale de la locale', () => {
    expect(stepsText(state(), 'en')).toBe('6,400 steps · 4.2 km today');
  });

  test('une distance ronde ne porte pas « ,0 »', () => {
    expect(stepsText(state({ distanceMeters: 2000 }), 'fr').replace(NBSP, ' ')).toBe('6 400 pas · 2 km aujourd’hui');
  });

  test('en arabe, les chiffres de la locale', () => {
    expect(stepsText(state(), 'ar')).toContain(new Intl.NumberFormat('ar').format(6400));
  });
});

describe('la forme lue', () => {
  test('« Awa a fait 6 400 pas aujourd’hui, 4,2 kilomètres », sans genre', () => {
    expect(stepsSpoken('Awa', state(), 'fr').replace(NBSP, ' ')).toBe('Awa a fait 6 400 pas aujourd’hui, 4,2 kilomètres');
    expect(stepsSpoken('Awa', withoutDistance(), 'fr').replace(NBSP, ' ')).toBe('Awa a fait 6 400 pas aujourd’hui');
    expect(stepsSpoken('Awa', state(), 'en')).toBe('Awa walked 6,400 steps today, 4.2 kilometers');
  });
});

describe('quand l’état se dit', () => {
  const expiresAt = Date.parse('2026-12-05T01:00:00.000Z');

  test('tant que le jour de l’émetteur dure : jusqu’à son minuit local (la fin de service moins la grâce)', () => {
    expect(isStepsStateShown(state(), expiresAt - 121 * 60_000)).toBe(true);
    expect(isStepsStateShown(state(), expiresAt - 120 * 60_000)).toBe(false);
  });

  test('passé la fin de service, jamais', () => {
    expect(isStepsStateShown(state(), expiresAt)).toBe(false);
  });

  test('un état illisible dans le temps ne se dit pas', () => {
    expect(isStepsStateShown(state({ expiresAt: 'demain' }), Date.parse('2026-12-04T15:30:00.000Z'))).toBe(false);
  });
});

describe('l’accord', () => {
  const VERSION = '2026-12-04';
  test('donné sur le texte courant, périmé, absent, ou refusé sous 15 ans', () => {
    expect(stepsConsentView({ consentedAt: '2026-12-04T08:00:00.000Z', consentVersion: VERSION, currentVersion: VERSION }, { minor: false })).toBe('on');
    expect(stepsConsentView({ consentedAt: '2026-12-01T08:00:00.000Z', consentVersion: '2026-11-01', currentVersion: VERSION }, { minor: false })).toBe('stale');
    expect(stepsConsentView({ consentedAt: null, consentVersion: null, currentVersion: VERSION }, { minor: false })).toBe('off');
    expect(stepsConsentView({ consentedAt: null, consentVersion: null, currentVersion: VERSION }, { minor: true })).toBe('minor');
  });
});
