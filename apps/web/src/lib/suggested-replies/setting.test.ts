import { afterEach, describe, expect, test } from 'bun:test';

import { fixtureAppPreferences } from '@/lib/api/fixtures-app-preferences';
import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/me-keys';
import { appQueryClient } from '@/lib/api/query-client';

import { suggestedRepliesEnabled, suggestedRepliesEnabledIn } from './setting';

/**
 * LE RÉGLAGE DES RÉPONSES SUGGÉRÉES SE LIT DANS LE CACHE DU COMPTE (#22911, D4 #22886)
 * — jamais une lecture réseau devant les puces : absent, inconnu ou pas encore lu,
 * il vaut ACTIVÉ ; seul un `false` servi les éteint.
 */
afterEach(() => {
  appQueryClient.clear();
});

describe('suggestedRepliesEnabledIn', () => {
  test('ACTIVÉ quand rien n’est lu, quand la clé manque ou quand elle vaut vrai ; coupé sur `false` seulement', () => {
    expect(suggestedRepliesEnabledIn(undefined)).toBe(true);
    expect(suggestedRepliesEnabledIn({})).toBe(true);
    expect(suggestedRepliesEnabledIn({ suggestedRepliesEnabled: true })).toBe(true);
    expect(suggestedRepliesEnabledIn({ suggestedRepliesEnabled: false })).toBe(false);
  });
});

describe('suggestedRepliesEnabled — le cache des préférences', () => {
  test('cache vide : les puces restent offertes, sans attendre le réseau', () => {
    expect(suggestedRepliesEnabled()).toBe(true);
  });

  test('le réglage lu à `false` les coupe, et le remettre à `true` les rend', () => {
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { ...fixtureAppPreferences(), suggestedRepliesEnabled: false });
    expect(suggestedRepliesEnabled()).toBe(false);
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { ...fixtureAppPreferences(), suggestedRepliesEnabled: true });
    expect(suggestedRepliesEnabled()).toBe(true);
  });

  test('un cache persisté avant le réglage (clé absente) les garde offertes', () => {
    const { suggestedRepliesEnabled: _absent, ...older } = fixtureAppPreferences();
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, older);
    expect(suggestedRepliesEnabled()).toBe(true);
  });
});
