import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { settle } from '@/test-support/kernel-bench';

beforeAll(() => ensureHappyDomRegistered({ url: 'http://localhost/' }));
afterEach(() => window.history.replaceState(null, '', '/'));
afterAll(() => releaseHappyDomIfRegistered());

const PLACE = { conversationId: 'c-1', messageId: 'm-1' };
const here = (): string => `${window.location.pathname}${window.location.search}`;

/** Les adresses par lesquelles on passe, dans l'ordre. */
async function going(from: string, place: { readonly conversationId: string; readonly messageId: string | null }) {
  const { openInChats } = await import('./kernel-open-chats');
  window.history.replaceState(null, '', from);
  const depth = window.history.length;
  openInChats(place);
  const first = here();
  await settle();
  return { first, last: here(), added: window.history.length - depth };
}

describe('ouvrir la conversation d’un message gardé (#26055)', () => {
  test('l’adresse nomme le message visé', async () => {
    expect(await going('/kernel', PLACE)).toEqual({ first: '/c/c-1?message=m-1', last: '/c/c-1?message=m-1', added: 1 });
  });

  test('sans le message, la conversation s’ouvre comme d’habitude', async () => {
    expect((await going('/kernel', { ...PLACE, messageId: null })).last).toBe('/c/c-1');
  });

  test('déjà à cette adresse, le message se redemande sans rien empiler', async () => {
    expect(await going('/c/c-1?message=m-1', PLACE)).toEqual({ first: '/c/c-1', last: '/c/c-1?message=m-1', added: 0 });
  });
});
