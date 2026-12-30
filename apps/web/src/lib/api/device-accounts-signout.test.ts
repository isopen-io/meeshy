import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { anonymousSessionsKey, sessionStore } from './session';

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

  test('les envois en attente des identités anonymes que le compte tenait partent avec lui', async () => {
    const { signOutOfThisDevice } = await import('./device-accounts');
    const { outboxDurability } = await import('@/lib/send/outbox-durability-instance');
    const { sendQueue } = await import('@/lib/send/send-queue-instance');
    /* Remplacement DIRECT, rendu en sortie : le shim de `bun:test` ne déclare pas `spyOn`. */
    const outbox: { forget: (viewerId: string) => Promise<void> } = outboxDurability;
    const shares: { forget: (viewerId: string) => Promise<void> } = sendQueue;
    const before = { outbox: outbox.forget, shares: shares.forget };
    const forgotten: string[] = [];
    outbox.forget = async (viewerId) => void forgotten.push(`fil:${viewerId}`);
    shares.forget = async (viewerId) => void forgotten.push(`partage:${viewerId}`);
    try {
      sessionStore.getState().establish({ user: { id: 'u-ada', username: 'ada', displayName: 'Ada' }, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3_600 });
      globalThis.localStorage.setItem(anonymousSessionsKey('u-ada'), JSON.stringify([{ sessionToken: 'anon-1', guest: { participantId: 'p-1', nickname: 'Invitée', conversationId: 'c1', link: 'lnk', mayWrite: true }, expiresAt: Date.now() + 60_000 }]));

      void signOutOfThisDevice();
      const until = Date.now() + 2_000;
      while (forgotten.length < 4 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));

      expect([...forgotten].sort()).toEqual(['fil:p-1', 'fil:u-ada', 'partage:p-1', 'partage:u-ada']);
    } finally {
      outbox.forget = before.outbox;
      shares.forget = before.shares;
    }
  });
});
