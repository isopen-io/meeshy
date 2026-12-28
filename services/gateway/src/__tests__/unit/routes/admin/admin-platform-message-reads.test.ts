/**
 * @jest-environment node
 *
 * Les deux lectures d'administration qui traversent TOUTES les conversations suivent la règle de leur jumelle (la
 * lecture d'une conversation) : motif écrit sauf pour le rang souverain, et une trace, modération comprise.
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerContentRoutes } from '../../../../routes/admin/content';

const ADMIN_ID = '507f1f77bcf86cd799439011';
const REASON = 'signalement 4821 à vérifier';

const makePrisma = () => ({
  message: { findMany: jest.fn<any>().mockResolvedValue([]), count: jest.fn<any>().mockResolvedValue(0) },
  adminAuditLog: { create: jest.fn<any>().mockResolvedValue({}) },
});

let app: FastifyInstance;
const mount = async (role: string) => {
  const prisma = makePrisma();
  app = Fastify({ logger: false });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = { isAuthenticated: true, registeredUser: { id: ADMIN_ID, role, username: 'a' }, userId: ADMIN_ID };
  });
  app.register(registerContentRoutes);
  await app.ready();
  return prisma;
};
afterEach(async () => { await app.close(); });

describe.each([
  ['/messages', 'ADMIN_MESSAGES_LISTED'],
  ['/translations', 'ADMIN_TRANSLATIONS_LISTED'],
])('GET /admin%s', (url, action) => {
  it('refuse un rang sans la permission, sans rien lire', async () => {
    const prisma = await mount('ANALYST');
    const response = await app.inject({ method: 'GET', url, query: { reason: REASON } });

    expect(response.statusCode).toBe(403);
    expect(prisma.message.findMany).not.toHaveBeenCalled();
  });

  it('refuse un administrateur sans motif écrit', async () => {
    const prisma = await mount('ADMIN');

    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url, query: { reason: 'court' } })).statusCode).toBe(400);
    expect(prisma.message.findMany).not.toHaveBeenCalled();
  });

  it.each(url === '/messages' ? ['ADMIN', 'MODERATOR'] : ['ADMIN'])('sert %s qui motive sa lecture, et la consigne', async (role) => {
    const prisma = await mount(role);
    const response = await app.inject({ method: 'GET', url, query: { reason: REASON } });

    expect(response.statusCode).toBe(200);
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.adminAuditLog.create.mock.calls[0][0]).toMatchObject({
      data: { adminId: ADMIN_ID, action, entity: 'Message', metadata: JSON.stringify({ reason: REASON }) },
    });
  });

  it('dispense le rang souverain du motif, jamais de la trace', async () => {
    const prisma = await mount('BIGBOSS');

    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200);
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
  });
});
