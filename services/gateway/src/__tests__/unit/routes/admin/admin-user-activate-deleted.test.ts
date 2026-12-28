/**
 * @jest-environment node
 *
 * « Activer » un membre supprimé est refusé avant toute écriture, et le refus nomme le geste qui le rend. Un membre
 * seulement désactivé s'active comme avant. L'écriture elle-même est prouvée par `ban-lift-mongod.test.ts`.
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import type { FullUser } from '@meeshy/shared/types';
import { AccountRemovedError } from '../../../../services/admin/admin-account-removed';
import { UserManagementService } from '../../../../services/admin/user-management.service';
import { userAdminRoutes } from '../../../../routes/admin/users';

const ADMIN = { id: '507f1f77bcf86cd799439011', role: 'BIGBOSS', username: 'chef' };
const MEMBER_ID = '507f1f77bcf86cd799439022';

let app: FastifyInstance;
const mount = async (over: Record<string, unknown> = {}) => {
  const row = {
    id: MEMBER_ID, username: 'membre', email: 'membre@example.com', firstName: 'Awa', lastName: 'Diop', displayName: 'Awa', role: 'USER',
    isActive: false, deactivatedAt: new Date('2026-09-01'), deletedAt: null, ...over,
  } as unknown as FullUser;
  const service = UserManagementService.prototype;
  jest.spyOn(service, 'getUserById').mockResolvedValue(row);
  const updateUser = jest.spyOn(service, 'updateUser').mockResolvedValue(row);
  const updateStatus = jest.spyOn(service, 'updateStatus').mockResolvedValue({ ...row, isActive: true });
  const audit = jest.fn<any>().mockResolvedValue({});
  app = Fastify({ logger: false });
  app.decorate('prisma', {
    user: { findUnique: jest.fn<any>().mockResolvedValue(row) },
    participant: { findMany: jest.fn<any>().mockResolvedValue([]), updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    adminAuditLog: { create: audit },
  } as never);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = { isAuthenticated: true, registeredUser: ADMIN, userId: ADMIN.id };
  });
  app.register(userAdminRoutes);
  await app.ready();
  const patch = (body: Record<string, unknown>) => app.inject({ method: 'PATCH', url: `/admin/users/${MEMBER_ID}`, payload: { reason: 'Demande du membre', ...body } });
  return { patch, updateUser, updateStatus, audit };
};
afterEach(async () => {
  await app.close();
  jest.restoreAllMocks();
});

describe('PATCH /admin/users/:userId — activer un membre', () => {
  it('refuse un membre supprimé sans rien écrire, et nomme la restauration', async () => {
    const { patch, updateUser, updateStatus, audit } = await mount({ deletedAt: new Date('2026-09-02') });

    const response = await patch({ isActive: true, displayName: 'Nouveau nom' });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ success: false, code: 'MEMBER_ACCOUNT_DELETED', error: expect.stringContaining('restore') });
    expect(updateUser).not.toHaveBeenCalled();
    expect(updateStatus).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('refuse un membre supprimé pendant le geste', async () => {
    const { patch, updateStatus, audit } = await mount();
    updateStatus.mockRejectedValue(new AccountRemovedError());

    const response = await patch({ isActive: true });

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('MEMBER_ACCOUNT_DELETED');
    expect(audit).not.toHaveBeenCalled();
  });

  it('active un membre désactivé', async () => {
    const { patch, updateStatus } = await mount();

    expect((await patch({ isActive: true })).statusCode).toBe(200);
    expect(updateStatus).toHaveBeenCalledWith(MEMBER_ID, { isActive: true });
  });

  it('modifie encore la fiche d’un membre supprimé quand le geste ne l’active pas', async () => {
    const { patch, updateUser } = await mount({ deletedAt: new Date('2026-09-02') });

    expect((await patch({ displayName: 'Nouveau nom' })).statusCode).toBe(200);
    expect(updateUser).toHaveBeenCalledTimes(1);
  });
});
