/**
 * #21181 — l’administrateur ferme une SÉLECTION de sessions d’un membre :
 * aucune condition d’ancienneté, une ligne d’audit `scope: 'some'`, chaque
 * socket fermé coupé, et le membre informé sans que l’administrateur soit nommé.
 * Harnais repris de `user-sessions-team-closure.test.ts`.
 */
import Fastify, { FastifyInstance } from 'fastify';

const mockAudit: Record<string, jest.Mock> = { createAuditLog: jest.fn() };
const mockSessionService: Record<string, jest.Mock> = {
  invalidateSession: jest.fn(),
  invalidateAllSessions: jest.fn(),
};
const mockEmail: Record<string, jest.Mock> = { sendSecurityAlertEmail: jest.fn() };

jest.mock('../../../../services/admin/user-management.service', () => ({
  UserManagementService: jest.fn().mockImplementation(() => ({ getUserById: jest.fn() })),
}));
jest.mock('../../../../services/admin/user-audit.service', () => ({
  UserAuditService: jest.fn().mockImplementation(() => mockAudit),
}));
jest.mock('../../../../services/admin/user-sanitization.service', () => ({
  sanitizationService: { sanitizeUser: jest.fn((u: unknown) => u), sanitizeUsers: jest.fn((u: unknown) => u) },
}));
jest.mock('../../../../services/admin/permissions.service', () => ({
  permissionsService: {
    hasPermission: jest.fn().mockReturnValue(true),
    canManageUser: jest.fn().mockReturnValue(true),
    canModifyUser: jest.fn().mockReturnValue(true),
    canChangeRole: jest.fn().mockReturnValue(true),
    canViewPresence: jest.fn().mockReturnValue(true),
  },
}));
const mockClaimed = new Set<string>();
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: jest.fn(() => ({
    del: jest.fn(),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn(),
    setnx: jest.fn(async (key: string) => {
      if (mockClaimed.has(key)) return false;
      mockClaimed.add(key);
      return true;
    }),
  })),
}));
jest.mock('../../../../services/SessionService', () => ({
  invalidateSession: (...args: unknown[]) => mockSessionService.invalidateSession(...args),
  invalidateAllSessions: (...args: unknown[]) => mockSessionService.invalidateAllSessions(...args),
}));
jest.mock('../../../../services/EmailService', () => ({
  EmailService: jest.fn().mockImplementation(() => mockEmail),
}));

import { userAdminRoutes } from '../../../../routes/admin/users';
import { permissionsService } from '../../../../services/admin/permissions.service';
import { UserAuditAction } from '@meeshy/shared/types';

const MEMBER = {
  id: 'user123', role: 'USER', email: 'ada@example.com', username: 'ada', firstName: 'Ada', displayName: 'Ada',
  systemLanguage: 'de', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
};

const mockPrisma = {
  user: { findUnique: jest.fn() },
  userSession: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn() },
  securityEvent: { findMany: jest.fn(), count: jest.fn(), create: jest.fn() },
  accountDeletionRequest: { count: jest.fn(async () => 0) },
};

function buildApp(sockets: Array<{ emit: jest.Mock; disconnect: jest.Mock; data?: Record<string, unknown> }> = []): FastifyInstance {
  const app = Fastify({ logger: false });
  app.decorate('prisma', mockPrisma);
  app.decorate('authenticate', async (request: { authContext: unknown }) => {
    request.authContext = {
      isAuthenticated: true,
      isAnonymous: false,
      registeredUser: { id: 'admin123', role: 'ADMIN', username: 'admin', email: 'admin@example.com' },
    };
  });
  app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => ({ in: () => ({ fetchSockets: async () => sockets }) }) }) });
  app.register(userAdminRoutes);
  return app;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockClaimed.clear();
  (permissionsService.hasPermission as jest.Mock).mockReturnValue(true);
  (permissionsService.canManageUser as jest.Mock).mockReturnValue(true);
  mockPrisma.user.findUnique.mockImplementation(async (args: { select?: Record<string, boolean> }) =>
    args?.select?.email ? MEMBER : { id: MEMBER.id, role: 'USER' });
  mockPrisma.userSession.findMany.mockResolvedValue([]);
  mockPrisma.userSession.count.mockResolvedValue(0);
  mockPrisma.userSession.findFirst.mockResolvedValue({ id: 'sess-1' });
  mockPrisma.securityEvent.findMany.mockResolvedValue([]);
  mockPrisma.securityEvent.count.mockResolvedValue(0);
  mockPrisma.securityEvent.create.mockResolvedValue({});
  mockAudit.createAuditLog.mockResolvedValue(undefined);
  mockSessionService.invalidateSession.mockResolvedValue(true);
  mockSessionService.invalidateAllSessions.mockResolvedValue(3);
  mockEmail.sendSecurityAlertEmail.mockResolvedValue({ success: true });
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

const ID_A = '507f1f77bcf86cd799439051';
const ID_B = '507f1f77bcf86cd799439052';
const ID_AUTRUI = '507f1f77bcf86cd799439053';

describe('POST /admin/users/:userId/sessions/revoke — fermer une sélection', () => {
  it('ferme les sessions cochées du membre, coupe leurs sockets, journalise scope « some » et informe le membre', async () => {
    mockPrisma.userSession.findMany.mockResolvedValue([{ id: ID_A }, { id: ID_B }]);
    mockPrisma.userSession.count.mockResolvedValue(1);
    const socketA = { emit: jest.fn(), disconnect: jest.fn(), data: { sessionId: ID_A } };
    const socketAutre = { emit: jest.fn(), disconnect: jest.fn(), data: { sessionId: 'vivante' } };
    const app = buildApp([socketA, socketAutre]);
    const res = await app.inject({
      method: 'POST', url: '/admin/users/user123/sessions/revoke', payload: { sessionIds: [ID_A, ID_B, ID_AUTRUI] },
    });
    await settle();
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ revokedCount: 2, revokedSessionIds: [ID_A, ID_B] });
    const where = mockPrisma.userSession.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ userId: 'user123', isValid: true });
    expect(mockSessionService.invalidateSession.mock.calls).toEqual([[ID_A, 'admin_revoke'], [ID_B, 'admin_revoke']]);
    expect(socketA.disconnect).toHaveBeenCalledWith(true);
    expect(socketAutre.disconnect).not.toHaveBeenCalled();
    expect(mockAudit.createAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user123',
      adminId: 'admin123',
      action: UserAuditAction.REVOKE_SESSION,
      metadata: { scope: 'some', sessionIds: [ID_A, ID_B], revokedCount: 2 },
    }));
    expect(mockPrisma.securityEvent.create.mock.calls[0][0].data).toMatchObject({
      userId: 'user123',
      metadata: { scope: 'some', sessionIds: [ID_A, ID_B] },
    });
    expect(JSON.stringify(mockPrisma.securityEvent.create.mock.calls[0][0].data)).not.toMatch(/admin123/);
    expect(mockEmail.sendSecurityAlertEmail).toHaveBeenCalledWith(expect.objectContaining({ alertType: 'session_closed_by_team' }));
  });

  it('ne lit que les sessions du membre nommé par la route — jamais un identifiant d’un autre compte', async () => {
    const app = buildApp();
    await app.inject({ method: 'POST', url: '/admin/users/user123/sessions/revoke', payload: { sessionIds: [ID_AUTRUI] } });
    await app.close();

    const { where } = mockPrisma.userSession.findMany.mock.calls[0][0];
    expect(where.userId).toBe('user123');
    expect(mockSessionService.invalidateSession).not.toHaveBeenCalled();
    expect(mockPrisma.securityEvent.create).not.toHaveBeenCalled();
  });

  it('refuse un corps invalide en 400 sans rien fermer', async () => {
    const app = buildApp();
    for (const payload of [{ sessionIds: [] }, { sessionIds: ['pas-un-id'] }, {}]) {
      const res = await app.inject({ method: 'POST', url: '/admin/users/user123/sessions/revoke', payload });
      expect(res.statusCode).toBe(400);
    }
    await app.close();
    expect(mockSessionService.invalidateSession).not.toHaveBeenCalled();
  });

  it('403 quand la hiérarchie ne surclasse pas la cible', async () => {
    (permissionsService.canManageUser as jest.Mock).mockReturnValue(false);
    const app = buildApp();
    const res = await app.inject({ method: 'POST', url: '/admin/users/user123/sessions/revoke', payload: { sessionIds: [ID_A] } });
    await app.close();

    expect(res.statusCode).toBe(403);
    expect(mockSessionService.invalidateSession).not.toHaveBeenCalled();
  });
});

describe("#21181 — un compte de l'équipe ne ferme pas SES PROPRES sessions par la console", () => {
  it.each([
    ['POST', '/admin/users/admin123/sessions/revoke', { sessionIds: [ID_A] }],
    ['DELETE', '/admin/users/admin123/sessions', undefined],
    ['DELETE', `/admin/users/admin123/sessions/${ID_A}`, undefined],
  ] as const)('%s %s rend 403 SELF_SESSIONS_USE_ACCOUNT et ne ferme rien', async (method, url, payload) => {
    mockPrisma.userSession.findMany.mockResolvedValue([{ id: ID_A }]);
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'admin123', role: 'ADMIN' });
    const app = buildApp();
    const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
    await app.close();

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('SELF_SESSIONS_USE_ACCOUNT');
    expect(mockSessionService.invalidateSession).not.toHaveBeenCalled();
    expect(mockSessionService.invalidateAllSessions).not.toHaveBeenCalled();
  });
});
