import { afterAll, beforeAll, expect, test } from 'bun:test';

import { anonymousSessionsKey, sessionStore } from '@/lib/api/session';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { outboxDurability, startOutboxDurability } from './outbox-durability-instance';

isolateSessionStore();
beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
});
afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

test('l’invité qui sort emporte ses messages en attente ; celui qu’un compte tient encore les garde (#8682)', async () => {
  const outbox: { forget: (viewerId: string) => Promise<void> } = outboxDurability;
  const before = outbox.forget;
  const forgotten: string[] = [];
  outbox.forget = async (viewerId) => void forgotten.push(viewerId);
  try {
    startOutboxDurability({ addEventListener: () => undefined });
    const session = sessionStore.getState();
    const guest = (id: string) => ({ participantId: id, nickname: 'Invitée', conversationId: `c-${id}`, link: 'lnk', mayWrite: true });
    session.establish({ user: { id: 'u-ada', username: 'ada', displayName: 'Ada' }, token: 'jwt', sessionToken: 'sess', expiresIn: 3_600 });
    session.adoptAnonymous({ sessionToken: 'anon-tenu', guest: guest('p-tenu') });
    /* Le magasin de l'application garde le stockage trouvé à son chargement : l'appareil du témoin est écrit ici. */
    globalThis.localStorage.setItem(anonymousSessionsKey('u-ada'), JSON.stringify([{ sessionToken: 'anon-tenu', guest: guest('p-tenu'), expiresAt: Date.now() + 60_000 }]));
    session.scopeAnonymous(null);
    session.clearSession();
    session.establishGuest({ sessionToken: 'anon-seul', guest: guest('p-seul') });
    session.clearSession();
    const until = Date.now() + 2_000;
    while (forgotten.length === 0 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(forgotten).toEqual(['p-seul']);
  } finally {
    outbox.forget = before;
    globalThis.localStorage.clear();
  }
});
