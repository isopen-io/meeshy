/**
 * @jest-environment node
 *
 * La liste des membres masque l'adresse e-mail à un rôle sans `canViewSensitiveData` : ni la recherche ni l'ordre
 * ne la lui rendent. Un administrateur, lui, cherche et trie par adresse comme avant.
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { userAdminRoutes } from '../../../../routes/admin/users';

const VIEWER_ID = '507f1f77bcf86cd799439011';

type ListArgs = { where: { OR?: ReadonlyArray<Record<string, unknown>> }; orderBy: Record<string, string> };

let app: FastifyInstance;
const list = async (role: string, query: Record<string, string>) => {
  const prisma = {
    user: { findMany: jest.fn<any>().mockResolvedValue([]), count: jest.fn<any>().mockResolvedValue(0) },
    adminAuditLog: { create: jest.fn<any>().mockResolvedValue({}) },
  };
  app = Fastify({ logger: false });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = { isAuthenticated: true, registeredUser: { id: VIEWER_ID, role, username: 'a' }, userId: VIEWER_ID };
  });
  app.register(userAdminRoutes);
  await app.ready();
  const response = await app.inject({ method: 'GET', url: '/admin/users', query });
  expect(response.statusCode).toBe(200);
  const [{ where, orderBy }] = prisma.user.findMany.mock.calls[0] as [ListArgs];
  expect(prisma.user.count.mock.calls[0]).toEqual([{ where }]);
  return { searched: (where.OR ?? []).flatMap((clause) => Object.keys(clause)), orderBy };
};
afterEach(async () => { await app.close(); });

const NAMES = ['username', 'displayName', 'firstName', 'lastName'];

describe('GET /admin/users — recherche et ordre par adresse e-mail', () => {
  it.each(['MODERATOR', 'AUDIT'])('%s cherche par les noms, jamais par l’adresse que la réponse lui masque', async (role) => {
    expect((await list(role, { search: 'awa.diop' })).searched).toEqual(NAMES);
  });

  it.each(['MODERATOR', 'AUDIT'])('%s qui trie par adresse reçoit l’ordre par défaut', async (role) => {
    expect((await list(role, { sortBy: 'email', sortOrder: 'asc' })).orderBy).toEqual({ createdAt: 'asc' });
  });

  it.each(['ADMIN', 'BIGBOSS'])('%s cherche et trie par adresse', async (role) => {
    const { searched, orderBy } = await list(role, { search: 'awa.diop', sortBy: 'email', sortOrder: 'asc' });

    expect(searched).toEqual([...NAMES, 'email']);
    expect(orderBy).toEqual({ email: 'asc' });
  });
});
