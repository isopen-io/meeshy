/**
 * @jest-environment node
 *
 * `Notification.actor` est une photo prise à la création : dès que l'auteur change d'avatar, l'adresse qu'elle porte ne
 * mène plus à son image. La liste SERVIE relit l'avatar d'aujourd'hui, en une seule requête pour toute la page.
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../utils/logger-enhanced', () => {
  const quiet = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
  return {
    ...jest.requireActual<Record<string, unknown>>('../../../utils/logger-enhanced'),
    enhancedLogger: { ...quiet, child: () => quiet },
  };
});

import { notificationRoutes } from '../../../routes/notifications';

const READER = '507f1f77bcf86cd799439001';
const ALICE = '507f1f77bcf86cd799439002';
const BOB = '507f1f77bcf86cd799439003';

type Account = { readonly id: string; readonly avatar: string | null };

const row = (id: string, actor: Record<string, unknown> | null) => ({
  id, userId: READER, type: 'post_like', priority: 'normal', content: 'a aimé votre post', actor,
  context: {}, metadata: {}, isRead: false, readAt: null, createdAt: new Date('2026-06-20T10:00:00Z'), expiresAt: null,
  delivery: { emailSent: false, pushSent: false },
});
const actor = (id: string, avatar: string) => ({ id, username: id === ALICE ? 'alice' : 'bob', avatar });

const inbox = async (rows: ReturnType<typeof row>[], accounts: () => Promise<Account[]>, query = '') => {
  const findUsers = jest.fn(accounts as (args: { where: { id: { in: string[] } } }) => Promise<Account[]>);
  const app = Fastify();
  app.decorate('authenticate', async (request: { user?: unknown }) => { request.user = { userId: READER }; });
  app.decorate('prisma', { notification: { findMany: async () => rows, count: async () => rows.length }, user: { findMany: findUsers } } as never);
  app.decorate('notificationService', { getUnreadCount: async () => rows.length } as never);
  await app.register(notificationRoutes);
  const response = await app.inject({ method: 'GET', url: `/notifications${query}` });
  await app.close();
  expect(response.statusCode).toBe(200);
  const { data } = response.json() as { data: { actor?: { avatar?: string | null } }[] };
  return { avatars: data.map((served) => served.actor?.avatar ?? null), findUsers };
};

describe('GET /notifications — l’avatar de l’auteur est celui d’aujourd’hui', () => {
  it.each(['', '?offset=0'])('l’avatar actuel remplace la photo d’époque (%s)', async (query) => {
    const { avatars } = await inbox([row('n1', actor(ALICE, '/ancien.jpg'))], async () => [{ id: ALICE, avatar: '/nouveau.jpg' }], query);

    expect(avatars).toEqual(['/nouveau.jpg']);
  });

  it('un auteur qui a retiré son avatar n’en a plus', async () => {
    const { avatars } = await inbox([row('n1', actor(BOB, '/ancien.jpg'))], async () => [{ id: BOB, avatar: null }]);

    expect(avatars).toEqual([null]);
  });

  it('une seule requête pour la page ; un auteur sans compte garde sa photo', async () => {
    const rows = [row('n1', actor(ALICE, '/a.jpg')), row('n2', actor(BOB, '/photo-bob.jpg')), row('n3', actor(ALICE, '/a.jpg'))];
    const { avatars, findUsers } = await inbox(rows, async () => [{ id: ALICE, avatar: '/nouveau.jpg' }]);

    expect(avatars).toEqual(['/nouveau.jpg', '/photo-bob.jpg', '/nouveau.jpg']);
    expect(findUsers.mock.calls.map(([args]) => args.where.id.in)).toEqual([[ALICE, BOB]]);
  });

  it('sans auteur, ou avec un auteur qui n’est pas un compte, rien n’est relu', async () => {
    const { avatars, findUsers } = await inbox([row('n1', null), row('n2', actor('systeme', '/logo.png'))], async () => []);

    expect(avatars).toEqual([null, '/logo.png']);
    expect(findUsers).not.toHaveBeenCalled();
  });

  it('une relecture en panne sert la liste avec les photos d’époque', async () => {
    const { avatars } = await inbox([row('n1', actor(ALICE, '/ancien.jpg'))], async () => Promise.reject(new Error('base indisponible')));

    expect(avatars).toEqual(['/ancien.jpg']);
  });
});
