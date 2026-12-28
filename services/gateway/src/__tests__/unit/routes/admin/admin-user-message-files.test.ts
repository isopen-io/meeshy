/**
 * @jest-environment node
 *
 * Les fichiers que quelqu'un envoie dans ses messages suivent la règle de la lecture d'une conversation : rang
 * d'administration, motif écrit sauf pour le rang souverain, et une trace. Sans cela la ligne reste, son adresse et
 * son nom non.
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { userAdminRoutes } from '../../../../routes/admin/users';

const ADMIN_ID = '507f1f77bcf86cd799439011';
const MEMBER_ID = '507f1f77bcf86cd799439022';
const REASON = 'signalement 4821 à vérifier';
const file = (id: string, extra: Record<string, unknown> = {}) => ({
  id, originalName: `${id}.png`, mimeType: 'image/png', fileUrl: `2026/12/x/${id}.png`, thumbnailUrl: `2026/12/x/t-${id}.png`,
  fileSize: 1, width: 1, height: 1, duration: null, createdAt: new Date(), ...extra,
});
const UNPROTECTED = { isViewOnce: false, isBlurred: false, effectFlags: 0 };

const makePrisma = () => ({
  user: { findUnique: jest.fn<any>().mockResolvedValue({ id: MEMBER_ID }) },
  post: { findMany: jest.fn<any>().mockResolvedValue([{ id: 'p1' }]) },
  postMedia: { findMany: jest.fn<any>().mockResolvedValue([file('post', { postId: 'p1' })]), count: jest.fn<any>().mockResolvedValue(1) },
  messageAttachment: {
    findMany: jest.fn<any>().mockResolvedValue([
      file('ordinary', { messageId: 'm1', ...UNPROTECTED, message: { ...UNPROTECTED, expiresAt: null, deletedAt: null } }),
      file('once', { messageId: 'm2', ...UNPROTECTED, message: { ...UNPROTECTED, isViewOnce: true, expiresAt: null, deletedAt: null } }),
    ]),
    count: jest.fn<any>().mockResolvedValue(2),
  },
  adminAuditLog: { create: jest.fn<any>().mockResolvedValue({}) },
});

let app: FastifyInstance;
const read = async (role: string, query: Record<string, string> = {}) => {
  const prisma = makePrisma();
  app = Fastify({ logger: false });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = { isAuthenticated: true, registeredUser: { id: ADMIN_ID, role, username: 'a' }, userId: ADMIN_ID };
  });
  app.register(userAdminRoutes);
  await app.ready();
  const response = await app.inject({ method: 'GET', url: `/admin/users/${MEMBER_ID}/media`, query });
  const lines = response.json().data as Array<{ id: string; fileUrl: string | null; thumbnailUrl: string | null; originalName: string | null; isProtected: boolean; fileSize: number }>;
  const urls = Object.fromEntries(lines.map((m) => [m.id, m.fileUrl]));
  return { prisma, response, urls, lines };
};
afterEach(async () => { await app.close(); });

describe('GET /admin/users/:userId/media', () => {
  it.each([
    ['sans motif', 'ADMIN', {}],
    ['avec un motif trop court', 'ADMIN', { reason: 'court' }],
    ['avec un motif fait d’espaces', 'ADMIN', { reason: 'a              ' }],
    ['pour un auditeur, motif ou non', 'AUDIT', { reason: REASON }],
    ['pour un modérateur, motif ou non', 'MODERATOR', { reason: REASON }],
  ])('garde la ligne et tait l’adresse des fichiers de messages %s', async (_cas, role, query) => {
    const { prisma, response, urls } = await read(role, query);

    expect(response.statusCode).toBe(200);
    expect(urls).toEqual({ post: '2026/12/x/post.png', ordinary: null, once: null });
    expect(prisma.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it.each(['MODERATOR', 'AUDIT'])('laisse à %s la ligne d’un fichier de message, sans vignette ni nom, et l’image publiée entière', async (role) => {
    const { lines } = await read(role, { reason: REASON });
    const line = Object.fromEntries(lines.map((m) => [m.id, m]));

    expect(line.ordinary).toMatchObject({ fileUrl: null, thumbnailUrl: null, originalName: null, isProtected: true, fileSize: 1, mimeType: 'image/png' });
    expect(line.post).toMatchObject({ fileUrl: '2026/12/x/post.png', thumbnailUrl: '2026/12/x/t-post.png', originalName: 'post.png', isProtected: false });
  });

  it('tait aussi le nom d’un fichier protégé, même à qui ouvre les autres', async () => {
    const { lines } = await read('BIGBOSS');

    expect(Object.fromEntries(lines.map((m) => [m.id, m.originalName]))).toEqual({ post: 'post.png', ordinary: 'ordinary.png', once: null });
  });

  it('ne consigne que les 500 premiers caractères du motif', async () => {
    const { prisma } = await read('ADMIN', { reason: 'm'.repeat(4000) });

    const { data } = prisma.adminAuditLog.create.mock.calls[0][0] as { data: { metadata: string } };
    expect(JSON.parse(data.metadata).reason).toBe('m'.repeat(500));
  });

  it.each([['ADMIN', { reason: REASON }], ['BIGBOSS', {}]])('les ouvre à %s, sauf les fichiers protégés, et le consigne', async (role, query) => {
    const { prisma, urls } = await read(role, query);

    expect(urls).toEqual({ post: '2026/12/x/post.png', ordinary: '2026/12/x/ordinary.png', once: null });
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.adminAuditLog.create.mock.calls[0][0]).toMatchObject({
      data: { adminId: ADMIN_ID, action: 'ADMIN_USER_MESSAGE_FILES_READ', entityId: MEMBER_ID },
    });
  });
});
