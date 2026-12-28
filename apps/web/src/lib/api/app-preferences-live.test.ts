import { afterEach, describe, expect, test } from 'bun:test';

import { suggestedRepliesEnabledFromCache } from './app-preferences-live';
import { fixtureAppPreferences } from './fixtures-app-preferences';
import { APP_PREFERENCES_QUERY_KEY } from './me-keys';
import { appQueryClient } from './query-client';

/**
 * LE RÉGLAGE DES RÉPONSES SUGGÉRÉES SE LIT DANS LE CACHE DU COMPTE (#22911, D4 #22886, #26795)
 * — jamais une lecture réseau devant les puces : absent, inconnu ou pas encore lu,
 * il vaut ACTIVÉ ; seul un `false` servi les éteint.
 */
afterEach(() => {
  appQueryClient.clear();
});

describe('suggestedRepliesEnabledFromCache — le cache des préférences', () => {
  test('cache vide : les puces restent offertes, sans attendre le réseau', () => {
    expect(suggestedRepliesEnabledFromCache()).toBe(true);
  });

  test('le réglage lu à `false` les coupe, et le remettre à `true` les rend', () => {
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { ...fixtureAppPreferences(), suggestedRepliesEnabled: false });
    expect(suggestedRepliesEnabledFromCache()).toBe(false);
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { ...fixtureAppPreferences(), suggestedRepliesEnabled: true });
    expect(suggestedRepliesEnabledFromCache()).toBe(true);
  });

  test('un cache persisté avant le réglage (clé absente) les garde offertes', () => {
    const { suggestedRepliesEnabled: _absent, ...older } = fixtureAppPreferences();
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, older);
    expect(suggestedRepliesEnabledFromCache()).toBe(true);
  });
});
