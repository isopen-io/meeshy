import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { sessionStore } from './session';

isolateSessionStore();

/**
 * LA DÉCONNEXION N'ATTEND PAS LE RÉSEAU POUR EFFACER (#8682) — hors ligne, ou
 * l'onglet fermé pendant la requête, les données du compte restaient sur
 * l'appareil alors que sa session en était déjà partie.
 */
beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const fetchBefore = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = fetchBefore;
  globalThis.localStorage.clear();
});

describe('se déconnecter de cet appareil', () => {
  test('la passerelle ne répond pas : les données locales du compte sont déjà parties, celles d’un autre restent', async () => {
    const { signOutOfThisDevice } = await import('./device-accounts');
    sessionStore.getState().establish({ user: { id: 'u-ada', username: 'ada', displayName: 'Ada' }, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3_600 });
    globalThis.localStorage.setItem('meeshy.reaction-replay.u_u-ada', '[]');
    globalThis.localStorage.setItem('meeshy.reaction-replay.u_u-bob', '[]');

    void signOutOfThisDevice();

    expect(sessionStore.getState().session.status).toBe('anonymous');
    expect(globalThis.localStorage.getItem('meeshy.reaction-replay.u_u-ada')).toBeNull();
    expect(globalThis.localStorage.getItem('meeshy.reaction-replay.u_u-bob')).toBe('[]');
  });
});
