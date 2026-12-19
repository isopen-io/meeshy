import { describe, expect, test } from 'bun:test';

import { createSessionStore, SESSION_STORAGE_KEY, type SessionStorage, type SessionUser } from './session';

/**
 * LA SESSION ACTIVE RETIENT L'ORIGINE DE SON API (#21245, audit F4). Le
 * `localStorage` est celui de la page, l'API celle que la configuration
 * sert : une session ouverte face à une passerelle n'est jamais présentée à
 * une autre. Elle reste sur le disque, et l'appareil demande une connexion.
 */

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const PRODUCTION = 'https://gate.meeshy.me';
const STAGING = 'https://gate.staging.meeshy.me';
const ada: SessionUser = { id: 'a1', username: 'ada' };

function memoryStorage(seed: Readonly<Record<string, string>> = {}): SessionStorage & { readonly raw: Map<string, string> } {
  const raw = new Map(Object.entries(seed));
  return {
    raw,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
    removeItem: (key) => {
      raw.delete(key);
    },
  };
}

const storeOn = (storage: SessionStorage, origin: string) => createSessionStore({ storage, now: () => NOW, origin });

describe('la session active et son origine', () => {
  test('se restaure face à l’origine qui l’a ouverte', () => {
    const storage = memoryStorage();
    storeOn(storage, PRODUCTION).getState().establish({ user: ada, token: 't-ada', sessionToken: 's-ada', expiresIn: 3600 });

    const reloaded = storeOn(storage, PRODUCTION);
    reloaded.getState().restoreSession();

    expect(reloaded.getState().session.status).toBe('authenticated');
  });

  test('n’est jamais présentée à une autre origine, et reste sur le disque', () => {
    const storage = memoryStorage();
    storeOn(storage, PRODUCTION).getState().establish({ user: ada, token: 't-ada', sessionToken: 's-ada', expiresIn: 3600 });

    const elsewhere = storeOn(storage, STAGING);
    elsewhere.getState().restoreSession();

    expect(elsewhere.getState().session).toEqual({ status: 'anonymous' });
    expect(storage.raw.get(SESSION_STORAGE_KEY) ?? '').toContain('t-ada');
  });

  test('une session d’invité suit la même règle', () => {
    const storage = memoryStorage();
    storeOn(storage, PRODUCTION)
      .getState()
      .establishGuest({ sessionToken: 's-guest', guest: { participantId: null, nickname: 'Invité', conversationId: 'c1', link: 'l1', mayWrite: true } });

    const elsewhere = storeOn(storage, STAGING);
    elsewhere.getState().restoreSession();

    expect(elsewhere.getState().session).toEqual({ status: 'anonymous' });
  });

  test('une session écrite avant l’origine appartient à l’origine qui la lit', () => {
    const storage = memoryStorage({
      [SESSION_STORAGE_KEY]: JSON.stringify({ token: 't-ada', sessionToken: 's-ada', user: ada, expiresAt: NOW + 60_000 }),
    });

    const store = storeOn(storage, STAGING);
    store.getState().restoreSession();

    expect(store.getState().session.status).toBe('authenticated');
  });
});
