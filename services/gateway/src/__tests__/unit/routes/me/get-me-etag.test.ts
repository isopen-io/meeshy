/**
 * C18 (#26652) — `GET /me` se revalide en 304 quand seule la présence a bougé.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import Fastify from 'fastify';

import { handleGetMe, meRouteSharedOptions } from '../../../../routes/me/get-me';

const account = {
  id: 'user-1', username: 'alice', email: 'alice@example.com', role: 'USER', displayName: 'Alice', systemLanguage: 'fr',
  isOnline: false, lastActiveAt: new Date('2026-12-28T08:00:00.000Z'), updatedAt: new Date('2026-12-28T08:00:00.000Z'),
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};
const presenceMoved = { isOnline: true, lastActiveAt: new Date('2026-12-28T09:00:00.000Z'), updatedAt: new Date('2026-12-28T09:00:00.000Z') };

const accountContext = (changes: Partial<typeof account> = {}) => {
  const registeredUser = { ...account, ...changes };
  return { type: 'user', isAuthenticated: true, isAnonymous: false, userId: registeredUser.id, registeredUser };
};
const guestContext = (participantId: string, language = 'es') => ({
  type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: participantId, participantId, displayName: 'Invité',
  anonymousUser: { id: participantId, username: 'ano', language, permissions: {} },
});

async function readTwice(first: unknown, second: unknown, query = '') {
  const contexts = [first, second];
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', { user: { findUnique: async () => null }, userPreferences: { findUnique: async () => null, findFirst: async () => null } } as never);
  app.get('/me', {
    schema: { response: meRouteSharedOptions.schema.response } as never,
    preHandler: async (request) => { (request as unknown as { authContext: unknown }).authContext = contexts.shift(); },
  }, handleGetMe);
  try {
    const before = await app.inject({ method: 'GET', url: `/me${query}` });
    const after = await app.inject({ method: 'GET', url: `/me${query}`, headers: { 'if-none-match': String(before.headers.etag) } });
    return { before, after };
  } finally {
    await app.close();
  }
}

describe('C18 #26652 — l’ETag de GET /me ne dépend pas de la présence', () => {
  it('seule la présence a bougé : 304, et le premier corps porte toujours ces champs', async () => {
    const { before, after } = await readTwice(accountContext(), accountContext(presenceMoved));

    expect(before.statusCode).toBe(200);
    expect(before.json().data.user).toMatchObject({ isOnline: false, lastActiveAt: '2026-12-28T08:00:00.000Z', updatedAt: '2026-12-28T08:00:00.000Z' });
    expect(after.statusCode).toBe(304);
    expect(after.body).toBe('');
  });

  it('un nom changé avec la présence : 200, corps à jour', async () => {
    const { after } = await readTwice(accountContext(), accountContext({ ...presenceMoved, displayName: 'Alice B.' }));

    expect(after.statusCode).toBe(200);
    expect(after.json().data.user).toMatchObject({ displayName: 'Alice B.', isOnline: true });
  });

  it('qui demande lui-même un champ de présence le voit changer', async () => {
    const { after } = await readTwice(accountContext(), accountContext(presenceMoved), '?fields=username,isOnline');

    expect(after.statusCode).toBe(200);
  });

  it('deux porteurs ne se valident jamais l’un l’autre, même sur une projection qui rend le même corps', async () => {
    const { after } = await readTwice(accountContext(), accountContext({ id: 'user-2' }), '?fields=systemLanguage');

    expect(after.statusCode).toBe(200);
  });

  it('un invité, dont les dates sont celles de la requête, revalide lui aussi en 304', async () => {
    const { before, after } = await readTwice(guestContext('p-1'), guestContext('p-1'));

    expect(before.statusCode).toBe(200);
    expect(after.statusCode).toBe(304);
    expect((await readTwice(guestContext('p-1'), guestContext('p-1', 'pt'))).after.statusCode).toBe(200);
  });
});
