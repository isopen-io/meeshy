import { afterEach, describe, expect, test } from 'bun:test';

import { APP_PREFERENCES_QUERY_KEY, TRANSLATION_RULES_QUERY_KEY } from '@/lib/api/me-keys';
import { served } from '@/lib/api/prism';
import { appQueryClient } from '@/lib/api/query-client';

import { syncAccountDisplayLanguages } from './account-display-languages';
import { accountDisplayStore } from './use-reader';

const story = { originalLanguage: 'es', translations: { fr: 'Bonjour', en: 'Hello' }, original: 'Hola', kind: 'story' } as const;
const shown = (): string => served({ ...story, preferredLanguages: accountDisplayStore.getState().languages }).text;
const openedFor = (kind: string) => ['fr', 'en'].map((target) => ({ source: 'es', target, kind, engine: '*' }));

let stop: () => void = () => undefined;

afterEach(() => {
  appQueryClient.removeQueries({ queryKey: APP_PREFERENCES_QUERY_KEY });
  appQueryClient.removeQueries({ queryKey: TRANSLATION_RULES_QUERY_KEY });
  stop();
});

describe('le réglage du compte, posé pour le lecteur de stories (#26314)', () => {
  test('sans réglage, l’original ; le réglage choisi puis retiré se suit sans recharger', () => {
    stop = syncAccountDisplayLanguages();
    expect(shown()).toBe('Hola');
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { translationDisplay: 'translated' });
    expect(shown()).not.toBe('Hola');
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { translationDisplay: 'original' });
    expect(shown()).toBe('Hola');
  });

  test('une paire ouverte puis fermée par le serveur se suit aussi, pour son contenu seul', () => {
    stop = syncAccountDisplayLanguages();
    appQueryClient.setQueryData(TRANSLATION_RULES_QUERY_KEY, openedFor('story'));
    const opened = shown();
    appQueryClient.setQueryData(TRANSLATION_RULES_QUERY_KEY, openedFor('message'));
    expect([opened === 'Hola', shown()]).toEqual([false, 'Hola']);
  });

  test('un cache qui parle d’autre chose ne change pas l’identité de la liste', () => {
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { translationDisplay: 'translated' });
    stop = syncAccountDisplayLanguages();
    const before = accountDisplayStore.getState().languages;
    appQueryClient.setQueryData(['autre', 'requete'], 1);
    expect(accountDisplayStore.getState().languages).toBe(before);
    appQueryClient.removeQueries({ queryKey: ['autre', 'requete'] });
  });
});
