import { describe, expect, test } from 'bun:test';

import { resolveWebPushConfig } from './config';

/**
 * `resolveWebPushConfig` — LA SEULE source de la configuration Firebase du
 * navigateur (#7306), modèle `resolveApiConfig` : une fonction pure qui lit
 * l'environnement de construction en paramètre, jamais `import.meta.env` en
 * direct. Une configuration incomplète éteint la fonctionnalité proprement :
 * `null`, pas une exception, pas un envoi à moitié renseigné.
 */

const FULL_ENV = {
  VITE_FIREBASE_API_KEY: 'api-key-123',
  VITE_FIREBASE_PROJECT_ID: 'meeshy-prod',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '1234567890',
  VITE_FIREBASE_APP_ID: '1:1234567890:web:abcdef',
  VITE_FIREBASE_VAPID_KEY: 'vapid-key-123',
} as const;

const REQUIRED_KEYS = Object.keys(FULL_ENV) as Array<keyof typeof FULL_ENV>;

describe('resolveWebPushConfig — les cinq clés donnent la configuration', () => {
  test('les cinq clés VITE_FIREBASE_* renseignées rendent la configuration', () => {
    expect(resolveWebPushConfig({ ...FULL_ENV })).toEqual({
      apiKey: 'api-key-123',
      projectId: 'meeshy-prod',
      messagingSenderId: '1234567890',
      appId: '1:1234567890:web:abcdef',
      vapidKey: 'vapid-key-123',
    });
  });

  test('une clé étrangère ne change rien', () => {
    expect(resolveWebPushConfig({ ...FULL_ENV, VITE_API_BASE: 'https://gate.meeshy.me' })).toEqual({
      apiKey: 'api-key-123',
      projectId: 'meeshy-prod',
      messagingSenderId: '1234567890',
      appId: '1:1234567890:web:abcdef',
      vapidKey: 'vapid-key-123',
    });
  });
});

describe('resolveWebPushConfig — une clé manquante ou vide éteint la fonctionnalité', () => {
  for (const key of REQUIRED_KEYS) {
    test(`sans ${key}, la configuration est null`, () => {
      const env = { ...FULL_ENV };
      delete env[key];
      expect(resolveWebPushConfig(env)).toBeNull();
    });

    test(`avec ${key} vide, la configuration est null`, () => {
      expect(resolveWebPushConfig({ ...FULL_ENV, [key]: '' })).toBeNull();
    });
  }

  test('une clé blanche ne vaut pas une valeur', () => {
    expect(resolveWebPushConfig({ ...FULL_ENV, VITE_FIREBASE_VAPID_KEY: '   ' })).toBeNull();
  });

  test('un environnement vide rend null', () => {
    expect(resolveWebPushConfig({})).toBeNull();
  });
});
