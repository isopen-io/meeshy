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

test('une identité anonyme échue emporte ce qu’elle laissait : au lancement, puis au premier changement de session (#8682)', async () => {
  const outbox: { forget: (viewerId: string) => Promise<void> } = outboxDurability;
  const before = outbox.forget;
  const forgotten: string[] = [];
  outbox.forget = async (viewerId) => void forgotten.push(viewerId);
  const held = (id: string, expiresAt: number) => ({ sessionToken: `anon-${id}`, guest: { participantId: id, nickname: 'Invitée', conversationId: `c-${id}`, link: 'lnk', mayWrite: true }, expiresAt });
  const onDevice = (...entries: readonly unknown[]) => globalThis.localStorage.setItem(anonymousSessionsKey('u-ada'), JSON.stringify(entries));
  const told = async (count: number) => {
    const until = Date.now() + 2_000;
    while (forgotten.length < count && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  try {
    onDevice(held('p-echu', Date.now() - 1), held('p-tenu', Date.now() + 60_000));
    startOutboxDurability({ addEventListener: () => undefined });
    await told(1);
    expect(forgotten).toEqual(['p-echu']);
    expect(globalThis.localStorage.getItem(anonymousSessionsKey('u-ada'))).toContain('p-tenu');

    onDevice(held('p-echu-depuis', Date.now() - 1));
    sessionStore.getState().establish({ user: { id: 'u-bob', username: 'bob', displayName: 'Bob' }, token: 'jwt', sessionToken: 'sess', expiresIn: 3_600 });
    await told(2);
    expect(forgotten).toEqual(['p-echu', 'p-echu-depuis']);
    expect(globalThis.localStorage.getItem(anonymousSessionsKey('u-ada'))).toBeNull();
  } finally {
    outbox.forget = before;
    globalThis.localStorage.clear();
  }
});
