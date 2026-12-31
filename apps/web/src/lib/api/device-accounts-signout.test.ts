import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { httpTransport } from './client';
import type { HttpRequest } from './http';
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

/* Le transport garde le `fetch` trouvé à son chargement : c'est lui qu'on tait, par remplacement DIRECT rendu en sortie. */
const transport: { request: (req: HttpRequest) => Promise<never> } = httpTransport as unknown as { request: (req: HttpRequest) => Promise<never> };
const requestBefore = transport.request;
const asked: HttpRequest[] = [];
beforeEach(() => {
  asked.length = 0;
  transport.request = (req) => {
    asked.push(req);
    return new Promise<never>(() => undefined);
  };
});
afterEach(async () => {
  transport.request = requestBefore;
  /* La déconnexion garde le compte LISTÉ, et la liste vit dans le module : laissée, l'écran de connexion du fichier suivant s'ouvre dessus. */
  const { accountVault } = await import('./device-accounts');
  accountVault.list().forEach(({ user }) => accountVault.forget(user.id));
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

  test('pendant une lecture anonyme, c’est le compte tenu derrière qui sort : sa session se ferme et ses données partent', async () => {
    const { signOutOfThisDevice } = await import('./device-accounts');
    sessionStore.getState().establish({ user: { id: 'u-ada', username: 'ada', displayName: 'Ada' }, token: 'jwt-ada', sessionToken: 'sess-ada', expiresIn: 3_600 });
    sessionStore.getState().adoptAnonymous({ sessionToken: 'anon-1', guest: { participantId: 'p-1', nickname: 'Invitée', conversationId: 'c1', link: 'lnk', mayWrite: true } });
    globalThis.localStorage.setItem('meeshy.reaction-replay.u_u-ada', '[]');

    void signOutOfThisDevice();

    expect(sessionStore.getState().session.status).toBe('anonymous');
    expect(globalThis.localStorage.getItem('meeshy.reaction-replay.u_u-ada')).toBeNull();
    /* La requête part après l'examen du jeton, un tour plus tard. */
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(asked.map((req) => (req.headers?.['X-Session-Token'] ?? JSON.stringify(req.body) ?? '').includes('sess-ada'))).toEqual([true]);
  });
});
